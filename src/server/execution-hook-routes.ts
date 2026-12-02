/**
 * Claude Code session lifecycle hooks.
 *
 * - /hooks/session-start — captures the Claude session ID for --resume
 * - /hooks/session-end — SessionEnd command hook callback: cleans up finished sessions
 */
import { execSync } from 'child_process';
import { writeFileSync, mkdirSync } from 'fs';
import path from 'path';
import os from 'os';
import { Router } from 'express';
import type { SessionId } from '@foundation/types';
import type { SessionRepository } from '@domain/session/repository.js';
import type { TerminalManager } from '@infrastructure/terminal/manager.js';
import type { ScheduledTaskRunRepository } from '@domain/scheduled-task/repository.js';
import { broadcast } from './events.js';

export interface ExecutionHookRouterDeps {
  terminal: TerminalManager;
  sessions: SessionRepository;
  taskRuns: ScheduledTaskRunRepository;
}

const SESSION_DATA_DIR = path.join(os.homedir(), '.workshop', 'sessions');

/**
 * Capture the full tmux scrollback and write it to <sessionDir>/output.txt.
 * The session dir persists for 7 days in the recycle bin — no SQLite blobs.
 */
function captureOutputToFile(sessionId: string, tmuxSession: string, maxLines = 500): void {
  try {
    const raw = execSync(
      `tmux capture-pane -t ${tmuxSession} -p -S -`,
      { stdio: 'pipe', encoding: 'utf-8', timeout: 5000 },
    );
    if (!raw.trim()) return;
    const lines = raw.split('\n');
    const content = lines.length > maxLines
      ? [`[... ${lines.length - maxLines} earlier lines omitted ...]`, ...lines.slice(-maxLines)].join('\n')
      : raw;
    const sessionDir = path.join(SESSION_DATA_DIR, sessionId);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(path.join(sessionDir, 'output.txt'), content.trimEnd() + '\n', 'utf-8');
  } catch {
    // Non-fatal — tmux may already be gone or dir unwritable
  }
}

export function createExecutionHookRouter(deps: ExecutionHookRouterDeps): Router {
  const router = Router();
  const { terminal, sessions, taskRuns } = deps;

  /**
   * SessionStart hook — Claude Code sends this when a session begins.
   * Captures the Claude session ID so we can later --resume it.
   */
  router.post('/hooks/session-start', (req, res) => {
    try {
      const workshopSessionId = req.headers['x-workshop-session'] as string | undefined;
      const claudeSessionId = req.body?.session_id;

      if (!workshopSessionId || !claudeSessionId) {
        res.json({});
        return;
      }

      const updated = sessions.updateClaudeResumeId(
        workshopSessionId as SessionId,
        claudeSessionId,
      );

      if (updated) {
        console.log(
          `Captured Claude session ID for ${workshopSessionId}: ${claudeSessionId}`,
        );
      }

      res.json({});
    } catch (err) {
      console.error('Session start hook error:', err);
      res.json({});
    }
  });

  /**
   * SessionEnd hook — called by scripts/session-end-hook.sh when ANY Claude session ends.
   * Destroys the tmux session + DB record so it doesn't linger.
   */
  router.post('/hooks/session-end', async (req, res) => {
    try {
      const sessionId =
        (req.headers['x-workshop-session'] as string | undefined) ||
        req.body.session_id;

      if (!sessionId) {
        res.json({ ok: true });
        return;
      }

      console.log(`Session ${sessionId} ended — cleaning up`);

      // Soft-delete the session into the recycle bin.
      // All sessions go to Recently Deleted on exit and are purged after 7 days.
      // Skip if already soft-deleted (user manually deleted, or sync loop retired it).
      // Exception: todo-dispatched background agents (background=true, no task run) stay
      // alive so the user can review or continue the conversation after it finishes.
      // Complete any scheduled-task run first — the sync loop often retires the session
      // before this hook lands, and the run must not be left 'running' when it does.
      let run: ReturnType<typeof taskRuns.findBySessionId> | undefined;
      try {
        run = taskRuns.findBySessionId(sessionId);
        if (run && run.status === 'running') {
          taskRuns.complete(run.id, 'completed');
          broadcast('scheduled-task:updated', run.taskId);
        }
      } catch (runErr) {
        console.warn(`Failed to complete scheduled task run for session ${sessionId}:`, runErr);
      }

      const session = sessions.findById(sessionId as SessionId);
      if (session?.deletedAt) {
        console.log(`Session ${sessionId} is already in the recycle bin — skipping`);
      } else if (session) {
        // Capture terminal output to <sessionDir>/output.txt before killing tmux.
        // The session dir persists for 7 days in the recycle bin — no SQLite blobs.
        // Todo-dispatched background agents: stay alive so the user can review the work.
        // Scheduled tasks (identified by a linked task run) and interactive sessions exit normally.
        const isTodoAgent = session.background && !run;
        if (isTodoAgent) {
          console.log(`Session ${sessionId} is a todo-dispatched agent — keeping alive after exit`);
          if (session.tmuxSession) {
            captureOutputToFile(sessionId, session.tmuxSession);
          }
        } else {
          if (session.tmuxSession) {
            captureOutputToFile(sessionId, session.tmuxSession);
          }
          try {
            await terminal.softDeleteSession(sessionId as SessionId);
            broadcast('session:deleted', sessionId);
          } catch (destroyErr) {
            console.error(`Failed to soft-delete session ${sessionId}:`, destroyErr);
          }
        }
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('Session end hook error:', err);
      res.json({ ok: true });
    }
  });

  return router;
}
