/**
 * Domain interface for terminal session management.
 *
 * Infrastructure provides the concrete implementation (tmux + node-pty).
 */
import type { Session, SessionId, SessionProvider, TrackId, TrackRepo } from '@foundation/types';
import type { TuiPrompt } from '@foundation/tui-prompt-types';

export interface CreateSessionOptions {
  systemPrompt?: string;
  workingDirectory?: string;
  /** Which AI CLI to use. Defaults to 'claude'. */
  provider?: SessionProvider;
  /** Model override passed to the AI CLI (claude: `--model`, e.g. "opus"). Ignored by other providers. */
  model?: string;
  /** If true, do not start the AI CLI in the tmux session. Defaults to false. */
  skipClaude?: boolean;
  /** If true, the session runs as a background agent. Defaults to false. */
  background?: boolean;
  /**
   * If true, run the AI CLI as an interactive, watchable TUI that stays alive
   * for follow-up chat — even when `background` is set — instead of the headless
   * `--print` mode that produces no visible output and auto-exits. Used by the
   * PR-review analyze flow so the user can watch the review happen and ask the
   * agent follow-up questions afterward.
   */
  interactive?: boolean;
  /** Todo ID if dispatched from a todo (used in system prompt extension). */
  todoId?: string;
  /** Initial prompt to send to the AI CLI (the task to work on). */
  initialPrompt?: string;
  /** Display name for the session (shown in the terminal pane header). */
  name?: string;
  /** Tool patterns to pre-approve (passed as --allowedTools to claude CLI). */
  allowedTools?: string[];
  /** Claude session ID to resume (passed as --resume to claude CLI). */
  claudeResumeId?: string;
  /** Per-session MCP server configs to inject into the session's settings.json */
  mcpServers?: Record<string, unknown>;
  /**
   * Per-session Claude Code plugin enablement map (pluginName → enabled),
   * written into the session's settings.json. Injected by the terminal
   * manager from the plugin registry — callers should not set this.
   */
  enabledPlugins?: Record<string, boolean>;
  /** If true, pass --dangerously-skip-permissions to Claude so it runs without permission prompts. */
  dangerouslySkipPermissions?: boolean;
  /** If true, skip the automatic background agent instructions appended to the system prompt. */
  skipBackgroundInstructions?: boolean;
  /** If true, create an isolated git worktree per repo for this session. */
  worktreeMode?: boolean;
  /** Repos to create worktrees for. Required when worktreeMode is true. */
  repos?: TrackRepo[];
  /** Fetch this ref from origin (e.g. `pull/12/head`) and start the worktree there instead of the default branch. */
  worktreeStartRef?: string;
  /** Start in the workspace root, not inside a single repo's worktree — keeps an untrusted checkout's .claude/.mcp.json from loading. */
  stayAtWorkspaceRoot?: boolean;
  /** Handoff: continue in another session's directory, taking ownership of its worktrees (moved, not copied), and stop its CLI. */
  handoffFrom?: { sessionId: SessionId; worktreeRoot?: string; workingDirectory: string };
  /** Issue key to append to the worktree branch name (e.g. "ASY-1402"). */
  issueKey?: string;
  /** Additional directories to pre-trust via --add-dir (e.g. track filesystem paths). */
  additionalDirs?: string[];
  /**
   * Called when the session is fully initialised (tmux running, CLI launched).
   * Fires asynchronously — the createSession promise resolves before this is called.
   * Use to broadcast readiness without blocking the HTTP response.
   */
  onReady?: (session: Session) => void;
}

export interface SyncResult {
  cleaned: { sessionId: SessionId; trackId: TrackId }[];
  suspended: { sessionId: SessionId; trackId: TrackId }[];
  dying: { sessionId: SessionId; trackId: TrackId }[];
  activityChanged: TrackId[];
  /** Sessions that transitioned working→idle and have stayed idle for the notify threshold. */
  idleAlerts: { sessionId: SessionId; trackId: TrackId; sessionName: string | undefined }[];
  /** Sessions that transitioned into needs-input from a known prior status (not first observation). */
  needsInputAlerts: { sessionId: SessionId; trackId: TrackId; sessionName: string | undefined }[];
}

export interface TerminalManager {
  createSession(trackId: TrackId, options?: CreateSessionOptions): Promise<Session>;
  destroySession(sessionId: SessionId): Promise<void>;
  /** Move session to recycle bin: kills tmux, marks deleted_at, preserves worktree unless `dropWorktrees` (also deletes their session branches). */
  softDeleteSession(sessionId: SessionId, opts?: { dropWorktrees?: boolean }): Promise<void>;
  /** Hard-delete any sessions whose deleted_at is older than retentionDays (default 7). */
  purgeExpiredSessions(retentionDays?: number): number;
  isSessionAlive(session: Session): boolean;
  /** Inject text into a live session's tmux pane and submit it (Enter).
   *  Resolves false if the session is unknown or not running. */
  sendInput(sessionId: SessionId, text: string): Promise<boolean>;
  /** Send tmux key names (callers must whitelist). Resolves false if unknown or not running. */
  sendKeys(sessionId: SessionId, keys: string[]): Promise<boolean>;
  /** The dialog currently on screen; undefined if the session is unknown or not running. */
  capturePrompt(sessionId: SessionId): TuiPrompt | null | undefined;
  syncSessionStates(): SyncResult;
  /** Resume all sessions marked 'suspended' that have a Claude resume ID. */
  resumeSuspendedSessions(): Promise<Session[]>;
  /**
   * Restore a session from the recycle bin: clears deleted_at, creates a fresh tmux
   * session, and re-launches Claude with --resume if a claudeResumeId is present,
   * otherwise drops to a bare shell at the original CWD.
   */
  restoreSession(sessionId: SessionId): Promise<Session>;
  /** Get the last time activity was detected for a session (ISO string), or undefined */
  getLastActivityAt(sessionId: SessionId): string | undefined;
  /** Whether a session is in the dying grace period (tmux dead, awaiting reap/suspend) */
  isDying(sessionId: SessionId): boolean;
  /** Get the current activity status of a session based on pane detection */
  getActivityStatus(sessionId: SessionId): 'working' | 'idle' | 'needs-input' | undefined;
  /** ISO timestamp of when the session raised its unread/attention highlight, or undefined */
  getAttentionSince(sessionId: SessionId): string | undefined;
  /** Apply a hook-reported activity status; `changed` is false when it matches the current status. */
  reportHookActivity(
    sessionId: SessionId,
    status: 'working' | 'idle' | 'needs-input',
  ): { trackId: TrackId; sessionName: string | undefined; changed: boolean } | undefined;
  /** Clear the attention highlight. Returns true if an entry was actually cleared. */
  clearAttention(sessionId: SessionId): boolean;
  /** A terminal client attached — while ≥1 viewer is attached, status transitions don't raise attention */
  viewerAttached(sessionId: SessionId): void;
  /** A terminal client detached */
  viewerDetached(sessionId: SessionId): void;
}
