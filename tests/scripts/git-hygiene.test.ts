import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.resolve(__dirname, '../../scripts/schedules/git-hygiene.sh');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false'];
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...ID, ...args], { encoding: 'utf-8', stdio: 'pipe' }).trim();

let dir: string;
let clone: string;
let output: string;

function commitFile(cwd: string, file: string, content: string, msg: string) {
  writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', msg);
}

beforeAll(() => {
  // realpath: git records worktree paths resolved (/private/var/... on macOS), and the script compares them to $HOME.
  dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'workshop-git-hygiene-')));
  const origin = path.join(dir, 'origin.git');
  const root = path.join(dir, 'root');
  clone = path.join(root, 'repo');
  mkdirSync(root);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, clone], { stdio: 'pipe' });
  git(clone, 'checkout', '-q', '-b', 'main');
  commitFile(clone, 'a.txt', 'a\n', 'init');
  git(clone, 'push', '-q', '-u', 'origin', 'main');

  // True merge.
  git(clone, 'checkout', '-q', '-b', 'merged');
  commitFile(clone, 'm.txt', 'm\n', 'merged work');
  // Squash merge: same diff lands on main as a different commit.
  git(clone, 'checkout', '-q', '-b', 'squashed', 'main');
  commitFile(clone, 's.txt', 's1\n', 'squash 1');
  commitFile(clone, 's.txt', 's2\n', 'squash 2');
  git(clone, 'checkout', '-q', 'main');
  git(clone, 'merge', '-q', '--ff-only', 'merged');
  git(clone, 'merge', '-q', '--squash', 'squashed');
  git(clone, 'commit', '-q', '-m', 'Squashed (#1)');
  git(clone, 'push', '-q', 'origin', 'main');

  git(clone, 'branch', 'workshop/leftover');
  git(clone, 'checkout', '-q', '-b', 'workshop/wip');
  commitFile(clone, 'w.txt', 'w\n', 'unpushed');
  git(clone, 'checkout', '-q', '-b', 'feature-unmerged', 'main');
  commitFile(clone, 'f.txt', 'f\n', 'unmerged');
  git(clone, 'checkout', '-q', 'main');
  // Merged, but checked out in a live worktree.
  git(clone, 'worktree', 'add', '-q', path.join(dir, 'live'), '-b', 'workshop/live');
  // Merged, checked out in a worktree whose directory is gone (stale record).
  git(clone, 'worktree', 'add', '-q', path.join(dir, 'gone'), '-b', 'workshop/stale');
  rmSync(path.join(dir, 'gone'), { recursive: true, force: true });
  git(clone, 'update-ref', 'refs/workshop/start/abc', 'HEAD');

  output = execFileSync('/bin/bash', [SCRIPT, root], {
    encoding: 'utf-8',
    // HOME = the temp dir, so the stale worktree counts as this machine's.
    env: { ...process.env, HOME: dir, WORKSHOP_DB: path.join(dir, 'no.db') },
  });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('git-hygiene.sh', () => {
  it('deletes merged, squash-merged and empty leftover branches, and those freed by worktree prune', () => {
    const branches = git(clone, 'branch', '--format=%(refname:short)').split('\n');
    for (const gone of ['merged', 'squashed', 'workshop/leftover', 'workshop/stale']) {
      expect(branches).not.toContain(gone);
    }
  });

  it('keeps the default branch, unmerged work, and branches checked out in live worktrees', () => {
    const branches = git(clone, 'branch', '--format=%(refname:short)').split('\n');
    expect(branches).toEqual(expect.arrayContaining(['main', 'workshop/wip', 'feature-unmerged', 'workshop/live']));
    expect(existsSync(path.join(dir, 'live'))).toBe(true);
  });

  it('clears workshop temp refs and reports kept workshop branches', () => {
    expect(git(clone, 'for-each-ref', 'refs/workshop/')).toBe('');
    expect(output).toContain('4 merged branch(es) deleted, 1 stale temp ref(s) cleared');
    expect(output).toContain('workshop/wip');
  });

  it('runs incremental maintenance', () => {
    expect(output).not.toContain('maintenance failed');
    expect(existsSync(path.join(clone, '.git', 'objects', 'info', 'commit-graphs'))).toBe(true);
  });
});

describe('git-hygiene.sh worktree prune guard', () => {
  it("leaves missing worktrees outside $HOME alone (another machine's or a container's)", () => {
    const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'workshop-git-hygiene-guard-')));
    try {
      const origin = path.join(d, 'origin.git');
      const repo = path.join(d, 'root', 'repo');
      mkdirSync(path.join(d, 'root'));
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
      execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'pipe' });
      git(repo, 'checkout', '-q', '-b', 'main');
      commitFile(repo, 'a.txt', 'a\n', 'init');
      git(repo, 'push', '-q', '-u', 'origin', 'main');
      git(repo, 'worktree', 'add', '-q', path.join(d, 'elsewhere'), '-b', 'workshop/elsewhere');
      rmSync(path.join(d, 'elsewhere'), { recursive: true, force: true });

      const out = execFileSync('/bin/bash', [SCRIPT, path.join(d, 'root')], {
        encoding: 'utf-8',
        env: { ...process.env, HOME: path.join(d, 'not-here'), WORKSHOP_DB: path.join(d, 'no.db') },
      });

      expect(out).toContain('worktree prune skipped');
      expect(git(repo, 'worktree', 'list')).toContain('elsewhere');
      expect(git(repo, 'branch', '--format=%(refname:short)')).toContain('workshop/elsewhere');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
