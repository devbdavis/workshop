import { execFile as execFileCb } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { promisify } from 'util';

const execFile = promisify(execFileCb);

/**
 * Remove a session's worktrees and delete the session branch recorded in
 * .worktree-meta.json. Async (big checkouts take a while to delete) and shell-free.
 * Only the recorded branch is deleted, never whatever HEAD the agent left the worktree on.
 */
export async function dropWorktrees(workspaceDir: string): Promise<void> {
  let meta: { repos: Array<{ path: string; name: string }>; branch?: string };
  try {
    meta = JSON.parse(readFileSync(path.join(workspaceDir, '.worktree-meta.json'), 'utf-8'));
  } catch {
    return;
  }
  for (const repo of meta.repos ?? []) {
    const worktreePath = path.join(workspaceDir, repo.name);
    if (existsSync(worktreePath)) {
      await execFile('git', ['-C', repo.path, 'worktree', 'remove', '--force', worktreePath]).catch((err) =>
        console.warn(`[worktree] failed to remove ${worktreePath}:`, err instanceof Error ? err.message : err),
      );
    }
    if (meta.branch) {
      await execFile('git', ['-C', repo.path, 'branch', '-D', meta.branch]).catch(() => {});
    }
  }
}
