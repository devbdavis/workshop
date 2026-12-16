import { describe, expect, it } from 'vitest';
import type { TrackRepo } from '@foundation/types';
import { rewritePathsForWorktree } from '@infrastructure/terminal/manager';

describe('rewritePathsForWorktree', () => {
  it('rewrites the repo path and its children but not sibling repos sharing a prefix', () => {
    const repos = [{ path: '/x/grafana' }] as TrackRepo[];
    const out = rewritePathsForWorktree('/x/grafana and /x/grafana/src, not /x/grafana-ops or /x/grafana2', repos, '/ws');
    expect(out).toBe('/ws/grafana and /ws/grafana/src, not /x/grafana-ops or /x/grafana2');
  });
});
