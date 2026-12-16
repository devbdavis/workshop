import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import type {
  AgentId,
  PrReviewFindingId,
  PrReviewId,
  PrReviewVerdict,
  RepoId,
  SessionId,
  SessionProvider,
  TrackId,
  Track,
  TrackRepo,
} from '@foundation/types';
import { isSessionProvider, resolveSessionProvider } from '@foundation/types.js';
import type { PrReviewRepository, PrReviewFindingInput } from '@domain/pr-review/repository';
import type { PrReviewDiscoveryPoller } from '@application/pr-review/discovery-poller';
import { composeReviewTrackContext, type TrackContextResolver } from '@application/pr-review/track-context.js';
import type { SessionRepository } from '@domain/session/repository';
import type { TrackRepository } from '@domain/track/repository';
import type { AgentRepository } from '@domain/agent/repository';
import type { SettingsRepository } from '@domain/repo/repository';
import type { FilesystemAgentScanner } from '@infrastructure/agents/filesystem-scanner.js';
import type { GhAdapter } from '@infrastructure/github/gh-adapter';
import type { GhReviewAdapter } from '@infrastructure/github/gh-review-adapter';
import { parsePrUrl } from '@infrastructure/forge/pr-url.js';
import { parseUnifiedDiff, isAnchorable, extractHunkForLine } from '@foundation/diff-utils.js';
import { broadcast } from './events.js';

const PR_REVIEW_AGENT_ID = 'global:pr-review' as AgentId;
const TRACK_SETTING_KEY = 'pr_review_track_id';
const PROVIDER_SETTING_KEY = 'pr_review_provider';
const MODEL_SETTING_KEY = 'pr_review_model';
/** GitHub `org/team` (e.g. grafana/syseng) — also read by the forge adapter in api.ts. */
const TEAM_SETTING_KEY = 'pr_review_team';
/** Event channel — the dashboard filters on event type, not trackId. */
const EVENT_TRACK = 'pr-reviews';

const VALID_VERDICTS: ReadonlySet<PrReviewVerdict> = new Set(['approve', 'request_changes', 'comment']);

export interface PrReviewRouterDeps {
  reviews: PrReviewRepository;
  discovery: PrReviewDiscoveryPoller;
  gh: GhAdapter;
  ghReview: Pick<GhReviewAdapter, 'fetchPrDiff' | 'submitPrReview'>;
  sessions: SessionRepository;
  tracks: TrackRepository;
  agents: AgentRepository;
  filesystemScanner: FilesystemAgentScanner;
  settings: SettingsRepository;
  projectRoot: string;
  trackContext: TrackContextResolver;
  /** Vault reference section for a track, or null when its vault is empty. */
  vaultContextFor: (track: Track) => string | null;
  terminal: {
    createSession: (
      trackId: TrackId,
      opts?: {
        systemPrompt?: string;
        background?: boolean;
        interactive?: boolean;
        initialPrompt?: string;
        provider?: SessionProvider;
        model?: string;
        name?: string;
        worktreeMode?: boolean;
        repos?: TrackRepo[];
        worktreeStartRef?: string;
        stayAtWorkspaceRoot?: boolean;
        dangerouslySkipPermissions?: boolean;
      },
    ) => Promise<{ id: SessionId; trackId: TrackId; tmuxSession: string; state: string }>;
    softDeleteSession: (sessionId: SessionId, opts?: { dropWorktrees?: boolean }) => Promise<void>;
  };
}

/** The pr-review skill body, inlined so the dashboard review works whether or not the skill is installed. */
function readReviewSkill(projectRoot: string): string {
  try {
    const raw = fs.readFileSync(path.join(projectRoot, 'templates', 'skills', 'pr-review', 'SKILL.md'), 'utf-8');
    return `\n\n## Skill: pr-review\n\n${raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()}`;
  } catch (err) {
    console.warn('[pr-review] pr-review skill template unreadable; dispatching with the agent prompt only:', err);
    return '';
  }
}

/** Raw finding as reported by the agent via the MCP tool. */
interface ReportedFinding {
  file?: unknown;
  line?: unknown;
  category?: unknown;
  summary?: unknown;
  failureScenario?: unknown;
  suggestedComment?: unknown;
}

function parseReportedFindings(raw: unknown): Omit<PrReviewFindingInput, 'anchored' | 'codeContext'>[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Omit<PrReviewFindingInput, 'anchored' | 'codeContext'>[] = [];
  for (const item of raw as ReportedFinding[]) {
    if (typeof item?.file !== 'string' || typeof item?.summary !== 'string') return null;
    const suggestedComment = typeof item.suggestedComment === 'string' && item.suggestedComment.trim().length > 0
      ? item.suggestedComment
      : item.summary;
    out.push({
      file: item.file,
      line: typeof item.line === 'number' && Number.isFinite(item.line) ? item.line : undefined,
      category: typeof item.category === 'string' ? item.category : undefined,
      summary: item.summary,
      failureScenario: typeof item.failureScenario === 'string' ? item.failureScenario : undefined,
      suggestedComment,
    });
  }
  return out;
}

export function createPrReviewRouter(deps: PrReviewRouterDeps): Router {
  const router = Router();
  const { reviews, discovery, gh, ghReview, sessions, tracks, agents, filesystemScanner, settings, projectRoot, trackContext, vaultContextFor, terminal } = deps;

  /** Best-effort: a resolver failure must not block the review itself. */
  async function resolveTrackContext(owner: string, repo: string) {
    try {
      return await trackContext.resolve(owner, repo);
    } catch (err) {
      console.warn('[pr-review] track context resolution failed:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  /** The dedicated system track that hosts analysis sessions (lazily created, id cached in settings). */
  function ensureReviewTrack(): TrackId {
    const cached = settings.get(TRACK_SETTING_KEY);
    if (cached && tracks.findById(cached as TrackId)) return cached as TrackId;
    const track = tracks.create({
      name: 'PR Reviews',
      description: 'Background analysis sessions dispatched from the PR Review dashboard.',
      label: 'system',
      status: 'active',
    });
    settings.set(TRACK_SETTING_KEY, track.id);
    return track.id;
  }

  router.get('/pr-reviews', (_req, res) => {
    const counts = reviews.countFindings();
    const rows = reviews
      .findAll()
      .filter((r) => r.state !== 'removed')
      .map((r) => ({
        ...r,
        findingCounts: counts.get(r.id) ?? { open: 0, total: 0 },
      }));
    res.json(rows);
  });

  router.get('/pr-reviews/:id', async (req, res) => {
    const review = reviews.findById(req.params.id as PrReviewId);
    if (!review) {
      res.status(404).json({ error: 'PR review not found' });
      return;
    }
    // Session info lets the UI open a terminal to converse with the review agent.
    // A dead row (retired by the stale-agent reaper, or otherwise gone) is reported
    // as no session at all, so the UI drops the "Chat with agent" affordance.
    const found = review.sessionId ? sessions.findById(review.sessionId) : null;
    const session = found && found.state !== 'dead' ? found : null;
    // Live head vs analyzed head → drives the "PR updated since analysis" hint and
    // the offer to re-analyze (incl. after a review was already submitted). Best-effort:
    // only pay the gh call once there is an analyzed head to compare against.
    let currentHeadSha: string | undefined;
    if (review.headSha && (review.state === 'ready' || review.state === 'submitted' || review.state === 'needs_rereview')) {
      try {
        currentHeadSha = (await gh.fetchPrSnapshot(review.prUrl)).headRefOid;
      } catch (err) {
        console.warn('[pr-review] head check failed:', err instanceof Error ? err.message : err);
      }
    }
    const resolved = await resolveTrackContext(review.repoOwner, review.repoName);
    res.json({
      ...review,
      findings: reviews.findingsByReview(review.id),
      trackContext: resolved && {
        track: resolved.track && { id: resolved.track.id, name: resolved.track.name },
        source: resolved.source,
        candidates: resolved.candidates,
      },
      currentHeadSha,
      prChangedSinceAnalysis: currentHeadSha != null && currentHeadSha !== review.headSha,
      session: session
        ? { id: session.id, trackId: session.trackId, name: session.name, state: session.state }
        : null,
    });
  });

  router.post('/pr-reviews/poll-now', async (_req, res) => {
    const added = await discovery.pollNow();
    res.json({ added });
  });

  const readSettings = () => ({
    provider: settings.get(PROVIDER_SETTING_KEY) ?? '',
    model: settings.get(MODEL_SETTING_KEY) ?? '',
    team: settings.get(TEAM_SETTING_KEY) ?? '',
  });

  // Which CLI/model runs review analysis sessions. Empty provider = follow the
  // workshop-wide default AI CLI; model applies to claude sessions (--model).
  router.get('/settings/pr-review', (_req, res) => {
    res.json(readSettings());
  });

  router.put('/settings/pr-review', (req, res) => {
    const { provider, model, team } = (req.body ?? {}) as { provider?: unknown; model?: unknown; team?: unknown };
    if (team !== undefined && (typeof team !== 'string' || !/^([\w.-]+\/[\w.-]+)?$/.test(team.trim()))) {
      res.status(400).json({ error: 'team must be empty or org/team-slug (e.g. grafana/syseng)' });
      return;
    }
    if (provider !== undefined) {
      if (provider !== '' && !isSessionProvider(provider)) {
        res.status(400).json({ error: 'provider must be empty (use default) or one of: claude, codex, gemini, cursor' });
        return;
      }
      settings.set(PROVIDER_SETTING_KEY, provider);
    }
    if (model !== undefined) {
      if (typeof model !== 'string') {
        res.status(400).json({ error: 'model must be a string' });
        return;
      }
      settings.set(MODEL_SETTING_KEY, model.trim());
    }
    if (typeof team === 'string') settings.set(TEAM_SETTING_KEY, team.trim());
    res.json(readSettings());
  });

  // Manual add by URL. Fetches metadata via gh so the sidebar entry is useful.
  router.post('/pr-reviews', async (req, res) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const parsed = parsePrUrl(url);
      if (!parsed) {
        res.status(400).json({
          error: 'Not a recognised PR URL (expected https://github.com/owner/repo/pull/N, or a Gitea host configured in tea)',
        });
        return;
      }
      const existing = reviews.findByUrl(url);
      if (existing) {
        // Pasting the URL of a removed PR is an explicit request to bring it back.
        if (existing.state === 'removed') {
          const restored = reviews.update(existing.id, { state: 'incoming' });
          broadcast('pr-review:updated', EVENT_TRACK, { reviewId: existing.id });
          res.json(restored);
          return;
        }
        res.json(existing);
        return;
      }
      const snapshot = await gh.fetchPrSnapshot(url);
      const review = reviews.upsertIncoming({
        prUrl: url,
        repoOwner: parsed.owner,
        repoName: parsed.repo,
        prNumber: parsed.number,
        prTitle: snapshot.prTitle,
        prAuthor: snapshot.prAuthor,
        prBranch: snapshot.headRefName,
        prBody: snapshot.prBody,
        discoveredVia: 'manual',
      });
      broadcast('pr-review:updated', EVENT_TRACK, { reviewId: review.id });
      res.status(201).json(review);
    } catch (err) {
      console.error('Failed to add PR for review:', err);
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch PR metadata' });
    }
  });

  // Dispatch the pr-review agent in a background session.
  router.post('/pr-reviews/:id/analyze', async (req, res) => {
    try {
      const review = reviews.findById(req.params.id as PrReviewId);
      if (!review) {
        res.status(404).json({ error: 'PR review not found' });
        return;
      }
      let agent = agents.findById(PR_REVIEW_AGENT_ID);
      if (!agent) agent = filesystemScanner.findById(PR_REVIEW_AGENT_ID, projectRoot);
      if (!agent) {
        res.status(500).json({ error: `Agent ${PR_REVIEW_AGENT_ID} not found — restart the server to auto-install template agents` });
        return;
      }
      const trackId = ensureReviewTrack();
      // Provider/model come from the PR-review settings; empty provider falls
      // back to the workshop-wide default AI CLI. Model applies to claude only.
      const providerSetting = settings.get(PROVIDER_SETTING_KEY);
      const provider = resolveSessionProvider(
        providerSetting && providerSetting.length > 0 ? providerSetting : undefined,
        settings.get('default_ai_cli'),
      );
      const model = settings.get(MODEL_SETTING_KEY)?.trim() || undefined;

      // Re-analysis: hand the agent the findings it already reported so it deduplicates
      // against them instead of re-flagging the same issues. (replaceFindings wipes the
      // old set when the new report lands, so this prompt is the only carry-over.)
      const priorFindings = reviews.findingsByReview(review.id).filter((f) => f.status !== 'dismissed');
      const dedupSection =
        priorFindings.length > 0
          ? [
              `This PR was already analyzed. The following ${priorFindings.length} finding(s) were reported previously${review.state === 'submitted' || review.state === 'needs_rereview' ? ' and posted to GitHub' : ''}. Do NOT report any of these again unless the surrounding code has materially changed — deduplicate against them and surface only NEW issues (typically in code changed since the last analysis):`,
              ...priorFindings.map((f, i) => `${i + 1}. ${f.file}${f.line ? `:${f.line}` : ''} — ${f.summary}`),
            ].join('\n')
          : null;

      const contextTrack = (await resolveTrackContext(review.repoOwner, review.repoName))?.track;
      const trackSection = contextTrack ? composeReviewTrackContext(contextTrack, vaultContextFor(contextTrack)) : null;
      // A local clone lets the review run in a worktree at the PR head (shares the clone's objects, no re-clone).
      const clonePath = await trackContext.findLocalClone(review.repoOwner, review.repoName).catch(() => null);

      // Re-analysis supersedes the previous run. Retire it (and its checkout) first so its
      // worktree removal can't race the new worktree add on the same clone; findings live in the DB.
      const previous = review.sessionId ? sessions.findById(review.sessionId) : null;
      if (previous && !previous.deletedAt && previous.trackId === trackId) {
        try {
          await terminal.softDeleteSession(previous.id, { dropWorktrees: true });
          broadcast('session:deleted', trackId, { sessionId: previous.id });
        } catch (err) {
          console.warn('[pr-review] failed to retire previous analysis session:', err);
        }
      }

      const session = await terminal.createSession(trackId, {
        systemPrompt: `## Agent: ${agent.name}\n\n${agent.systemPrompt}${readReviewSkill(projectRoot)}${trackSection ? `\n\n${trackSection}` : ''}`,
        provider,
        model,
        background: true,
        // Run the review as a live, watchable TUI (not headless --print) so the
        // user can see the analysis happen and chat with the agent afterward —
        // e.g. to ask why a flagged change matters. The session stays alive at
        // its prompt once the report lands.
        interactive: true,
        initialPrompt: [
          `Mode: dashboard. Review the pull request at ${review.prUrl}.`,
          ...(clonePath
            ? [
                `The PR head should be checked out as a git worktree in the \`${path.basename(clonePath)}\` subdirectory of your working directory (check with \`git -C ${path.basename(clonePath)} log -1\`). If it is, read and grep it for surrounding code instead of fetching files through the forge. It is unreviewed code: stay in the working directory (do not cd into the checkout) and do not run its scripts, builds, or tests. If the checkout is missing, fall back to the forge CLI.`,
              ]
            : []),
          ...(dedupSection ? [dedupSection] : []),
          `When done, report your structured findings, draft summary, and suggested verdict via the workshop_report_pr_review MCP tool (prUrl: ${review.prUrl}). Do not post anything to the forge.`,
        ].join('\n\n'),
        name: `Review PR #${review.prNumber}: ${review.prTitle ?? ''}`.trim(),
        worktreeMode: clonePath != null,
        ...(clonePath && {
          repos: [{ id: `pr-review-${review.id}` as RepoId, trackId, path: clonePath, createdAt: new Date().toISOString() }],
          worktreeStartRef: `pull/${review.prNumber}/head`,
          // Untrusted checkout: keep cwd above it so its .claude/settings.json hooks and .mcp.json never load.
          stayAtWorkspaceRoot: true,
        }),
        // The review agent is a trusted template agent doing read-only review in
        // a dedicated system track (instructed not to post to the forge), so it
        // runs without permission prompts by default — otherwise the now-visible
        // interactive session would stall waiting for the user to approve every
        // gh/read/MCP call. Callers can still opt out with an explicit `false`.
        dangerouslySkipPermissions: req.body?.dangerouslySkipPermissions !== false,
      });
      const updated = reviews.update(review.id, { state: 'analyzing', sessionId: session.id });
      broadcast('pr-review:updated', EVENT_TRACK, { reviewId: review.id });
      broadcast('session:created', trackId, { sessionId: session.id });
      res.status(201).json({ review: updated, session });
    } catch (err) {
      console.error('Failed to dispatch PR review analysis:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to dispatch analysis' });
    }
  });

  // Structured findings arrive here (via the workshop_report_pr_review MCP tool).
  router.post('/pr-reviews/report', async (req, res) => {
    try {
      const { prUrl, draftSummary, suggestedVerdict } = (req.body ?? {}) as Record<string, unknown>;
      if (typeof prUrl !== 'string') {
        res.status(400).json({ error: 'prUrl is required' });
        return;
      }
      const review = reviews.findByUrl(prUrl);
      if (!review) {
        res.status(404).json({ error: `No PR review registered for ${prUrl} — add it on the PR Reviews dashboard first` });
        return;
      }
      const findings = parseReportedFindings(req.body?.findings ?? []);
      if (findings === null) {
        res.status(400).json({ error: 'findings must be an array of { file, summary, suggestedComment, line?, category?, failureScenario? }' });
        return;
      }

      // Anchor findings against the current diff and capture display context.
      let enriched: PrReviewFindingInput[];
      let headSha: string | undefined;
      try {
        const [diff, snapshot] = await Promise.all([ghReview.fetchPrDiff(prUrl), gh.fetchPrSnapshot(prUrl)]);
        const parsed = parseUnifiedDiff(diff);
        headSha = snapshot.headRefOid;
        enriched = findings.map((f) => ({
          ...f,
          anchored: isAnchorable(parsed, f.file, f.line),
          codeContext: extractHunkForLine(parsed, f.file, f.line),
        }));
      } catch (err) {
        // gh hiccup must not lose the agent's work — store unanchored, fix at submit.
        console.warn('[pr-review] Could not anchor findings against diff:', err instanceof Error ? err.message : err);
        enriched = findings.map((f) => ({ ...f, anchored: false }));
      }

      const stored = reviews.replaceFindings(review.id, enriched);
      const updated = reviews.update(review.id, {
        state: 'ready',
        headSha,
        draftSummary: typeof draftSummary === 'string' ? draftSummary : undefined,
        suggestedVerdict: VALID_VERDICTS.has(suggestedVerdict as PrReviewVerdict)
          ? (suggestedVerdict as PrReviewVerdict)
          : undefined,
      });
      broadcast('pr-review:updated', EVENT_TRACK, { reviewId: review.id });
      res.json({ review: updated, findings: stored });
    } catch (err) {
      console.error('Failed to record PR review report:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record report' });
    }
  });

  // Remove a PR from the dashboard entirely. The row is kept (state=removed)
  // so discovery's upsert-by-URL never re-adds it; manual add-by-URL restores it.
  router.delete('/pr-reviews/:id', (req, res) => {
    const review = reviews.findById(req.params.id as PrReviewId);
    if (!review) {
      res.status(404).json({ error: 'PR review not found' });
      return;
    }
    reviews.update(review.id, { state: 'removed' });
    broadcast('pr-review:updated', EVENT_TRACK, { reviewId: review.id });
    res.status(204).end();
  });

  // Edit draft summary / verdict, or dismiss/restore the whole PR.
  router.patch('/pr-reviews/:id', (req, res) => {
    const review = reviews.findById(req.params.id as PrReviewId);
    if (!review) {
      res.status(404).json({ error: 'PR review not found' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const state = body.state;
    if (state !== undefined && state !== 'dismissed' && state !== 'incoming') {
      res.status(400).json({ error: 'state may only be set to dismissed or incoming' });
      return;
    }
    const updated = reviews.update(review.id, {
      draftSummary: typeof body.draftSummary === 'string' ? body.draftSummary : undefined,
      suggestedVerdict: VALID_VERDICTS.has(body.suggestedVerdict as PrReviewVerdict)
        ? (body.suggestedVerdict as PrReviewVerdict)
        : undefined,
      state: state as 'dismissed' | 'incoming' | undefined,
    });
    broadcast('pr-review:updated', EVENT_TRACK, { reviewId: review.id });
    res.json(updated);
  });

  // Dismiss-as-meh / restore / edit a single finding.
  router.patch('/pr-reviews/:id/findings/:findingId', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const status = body.status;
    if (status !== undefined && status !== 'open' && status !== 'dismissed') {
      res.status(400).json({ error: 'status may only be set to open or dismissed' });
      return;
    }
    const updated = reviews.updateFinding(req.params.findingId as PrReviewFindingId, {
      status: status as 'open' | 'dismissed' | undefined,
      suggestedComment: typeof body.suggestedComment === 'string' ? body.suggestedComment : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Finding not found' });
      return;
    }
    broadcast('pr-review:updated', EVENT_TRACK, { reviewId: updated.reviewId });
    res.json(updated);
  });

  // Post ONE GitHub review: kept findings as inline comments + summary body + verdict.
  router.post('/pr-reviews/:id/submit', async (req, res) => {
    try {
      const review = reviews.findById(req.params.id as PrReviewId);
      if (!review) {
        res.status(404).json({ error: 'PR review not found' });
        return;
      }
      const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
      const verdict = req.body?.verdict as PrReviewVerdict;
      if (!VALID_VERDICTS.has(verdict)) {
        res.status(400).json({ error: 'verdict must be approve, request_changes, or comment' });
        return;
      }
      if (body.length === 0) {
        res.status(400).json({ error: 'Review body must not be empty' });
        return;
      }

      const openFindings = reviews.findingsByReview(review.id).filter((f) => f.status === 'open');

      // Re-validate anchors against a fresh diff — pushes since analysis would 422 the review.
      const diff = await ghReview.fetchPrDiff(review.prUrl);
      const parsed = parseUnifiedDiff(diff);
      const inline = openFindings.filter((f) => isAnchorable(parsed, f.file, f.line));
      const unanchored = openFindings.filter((f) => !isAnchorable(parsed, f.file, f.line));

      const fullBody = [
        body,
        ...(unanchored.length > 0
          ? ['---', ...unanchored.map((f) => `**${f.file}${f.line ? `:${f.line}` : ''}** — ${f.suggestedComment}`)]
          : []),
      ].join('\n\n');

      await ghReview.submitPrReview(review.prUrl, {
        body: fullBody,
        verdict,
        comments: inline.map((f) => ({ path: f.file, line: f.line!, side: f.side, body: f.suggestedComment })),
      });

      reviews.markOpenFindingsPosted(review.id);
      const updated = reviews.update(review.id, {
        state: 'submitted',
        submittedAt: new Date().toISOString(),
        draftSummary: body,
        suggestedVerdict: verdict,
      });
      broadcast('pr-review:updated', EVENT_TRACK, { reviewId: review.id });
      res.json({ review: updated, inlineCount: inline.length, bodyCount: unanchored.length });
    } catch (err) {
      console.error('Failed to submit PR review:', err);
      res.status(502).json({ error: err instanceof Error ? err.message : 'Review submission failed' });
    }
  });

  return router;
}
