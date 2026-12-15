import type { GlobalRepo, GlobalRepoId, Track, TrackId } from '@foundation/types';
import type { GlobalRepoRepository, SettingsRepository } from '@domain/repo/repository';
import type { TrackRepository } from '@domain/track/repository';

/** Per-global-repo setting; absent = auto, 'none' = no track context, otherwise a TrackId. */
export const BINDING_KEY_PREFIX = 'pr_review_track_binding:';

export type TrackContextSource = 'bound' | 'auto' | 'none' | 'ambiguous' | 'unmatched';

export interface ResolvedTrackContext {
  track: Track | null;
  source: TrackContextSource;
  /** Tracks that hold the repo (what auto picks from). */
  candidates: { id: TrackId; name: string }[];
}

export interface TrackContextDeps {
  tracks: TrackRepository;
  globalRepos: GlobalRepoRepository;
  settings: SettingsRepository;
  remoteOf: (repoPath: string) => Promise<string | undefined>;
}

// ponytail: matches on the last two path segments, ignoring host and nested groups; add host if same-named repos collide across forges.
/** `git@host:owner/repo.git`, `https://host/owner/repo`, `ssh://git@host/owner/repo.git` → `owner/repo` (lowercased). */
export function repoSlugFromRemote(remote: string | undefined): string | null {
  if (!remote) return null;
  const m = remote.trim().match(/[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

export function readBinding(settings: SettingsRepository, repoId: GlobalRepoId): string {
  return settings.get(BINDING_KEY_PREFIX + repoId) || 'auto';
}

/** Tracks that can supply context: user tracks only (not archived, not the system PR Reviews track). */
export function isEligibleTrack(t: Track | null): t is Track {
  return !!t && t.status === 'active' && t.label !== 'system';
}

export function createTrackContextResolver(deps: TrackContextDeps) {
  const { tracks, globalRepos, settings } = deps;
  // ponytail: process-lifetime remote cache; a re-pointed origin needs a server restart.
  const remoteCache = new Map<string, string>();
  const slugOf = (path: string, knownRemote?: string): Promise<string | null> => {
    if (knownRemote) return Promise.resolve(repoSlugFromRemote(knownRemote));
    const hit = remoteCache.get(path);
    if (hit) return Promise.resolve(hit);
    // Misses aren't cached, so a remote added later shows up without a restart.
    return deps.remoteOf(path).then(repoSlugFromRemote, () => null).then((slug) => {
      if (slug) remoteCache.set(path, slug);
      return slug;
    });
  };

  /** Active tracks holding a checkout of `slug`, by remote or by link to a matching global repo. */
  async function tracksForSlug(slug: string, matchingRepoIds: Set<GlobalRepoId>): Promise<Track[]> {
    const out: Track[] = [];
    for (const track of tracks.findAll().filter(isEligibleTrack)) {
      for (const r of tracks.findReposByTrack(track.id)) {
        if ((r.repoId && matchingRepoIds.has(r.repoId)) || (await slugOf(r.path, r.remoteUrl)) === slug) {
          out.push(track);
          break;
        }
      }
    }
    return out;
  }

  async function globalReposForSlug(slug: string): Promise<GlobalRepo[]> {
    const all = globalRepos.findAll();
    const slugs = await Promise.all(all.map((g) => slugOf(g.path)));
    return all.filter((_, i) => slugs[i] === slug);
  }

  async function resolveFromSlug(slug: string, repos: GlobalRepo[]): Promise<ResolvedTrackContext> {
    const candidates = (await tracksForSlug(slug, new Set(repos.map((g) => g.id)))).map((t) => ({ id: t.id, name: t.name }));
    const explicit = repos.map((g) => readBinding(settings, g.id)).find((b) => b !== 'auto');
    if (explicit === 'none') return { track: null, source: 'none', candidates };
    if (explicit) {
      const bound = tracks.findById(explicit as TrackId);
      // A deleted/archived bound track falls through to auto rather than silently dropping context.
      if (isEligibleTrack(bound)) return { track: bound, source: 'bound', candidates };
    }
    if (candidates.length === 1) return { track: tracks.findById(candidates[0].id), source: 'auto', candidates };
    return { track: null, source: candidates.length > 1 ? 'ambiguous' : 'unmatched', candidates };
  }

  return {
    /** The track whose context a review of `owner/repo` should carry. */
    async resolve(owner: string, repo: string): Promise<ResolvedTrackContext> {
      const slug = `${owner}/${repo}`.toLowerCase();
      return resolveFromSlug(slug, await globalReposForSlug(slug));
    },

    /** A local clone of `owner/repo` to cut a review worktree from: registered repos first, then track repos. */
    async findLocalClone(owner: string, repo: string): Promise<string | null> {
      const slug = `${owner}/${repo}`.toLowerCase();
      const [global] = await globalReposForSlug(slug);
      if (global) return global.path;
      for (const track of tracks.findAll().filter(isEligibleTrack)) {
        for (const r of tracks.findReposByTrack(track.id)) {
          if ((await slugOf(r.path, r.remoteUrl)) === slug) return r.path;
        }
      }
      return null;
    },

    /** Per-global-repo binding + what auto would pick — drives the settings UI. */
    async listBindings() {
      const all = globalRepos.findAll();
      return Promise.all(
        all.map(async (g) => {
          const slug = await slugOf(g.path);
          const resolved = slug ? await resolveFromSlug(slug, [g]) : null;
          return {
            repoId: g.id,
            slug,
            binding: readBinding(settings, g.id),
            candidates: resolved?.candidates ?? [],
            effective: resolved?.track ? { id: resolved.track.id, name: resolved.track.name } : null,
            source: resolved?.source ?? 'unmatched',
          };
        }),
      );
    },
  };
}

export type TrackContextResolver = ReturnType<typeof createTrackContextResolver>;

/** System-prompt section carrying the track's context into the review session. */
export function composeReviewTrackContext(track: Track, vaultContext: string | null): string | null {
  const body = [track.context?.trim(), vaultContext].filter(Boolean).join('\n\n');
  if (!body) return null;
  return `## Track Context: ${track.name}\n\nThis PR's repository belongs to the "${track.name}" track. Use the context below — architecture, conventions, hot spots, review culture — to judge whether the change fits how this codebase actually works. It informs the review; it does not override the review bar.\n\n${body}`;
}
