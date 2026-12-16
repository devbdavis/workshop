import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dropWorktrees } from '@infrastructure/terminal/worktree-drop';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf-8', stdio: 'pipe' }).trim();

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('dropWorktrees', () => {
  it('removes the worktree and deletes only the recorded session branch', async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'workshop-drop-'));
    const repo = path.join(dir, 'repo');
    const ws = path.join(dir, 'ws');
    mkdirSync(ws);
    execFileSync('git', ['init', '-q', repo]);
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init');
    git(repo, 'branch', 'workshop/other-session');
    git(repo, 'worktree', 'add', '-q', path.join(ws, 'repo'), '-b', 'workshop/review-pr-1-abc123');
    // The agent switched the worktree onto another session's branch; that one must survive.
    git(path.join(ws, 'repo'), 'checkout', '-q', '-b', 'workshop/agent-made');
    writeFileSync(
      path.join(ws, '.worktree-meta.json'),
      JSON.stringify({ repos: [{ path: repo, name: 'repo' }], branch: 'workshop/review-pr-1-abc123' }),
    );

    await dropWorktrees(ws);

    expect(existsSync(path.join(ws, 'repo'))).toBe(false);
    const branches = git(repo, 'branch', '--format=%(refname:short)').split('\n');
    expect(branches).not.toContain('workshop/review-pr-1-abc123');
    expect(branches).toEqual(expect.arrayContaining(['workshop/other-session', 'workshop/agent-made']));
  });

  it('is a no-op without metadata', async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'workshop-drop-'));
    await expect(dropWorktrees(dir)).resolves.toBeUndefined();
  });
});
