import { describe, expect, it } from 'vitest';
import type { GlobalRepo, GlobalRepoId, Track, TrackId } from '@foundation/types';
import type { GlobalRepoRepository, SettingsRepository } from '@domain/repo/repository';
import type { TrackRepository } from '@domain/track/repository';
import {
  BINDING_KEY_PREFIX,
  composeReviewTrackContext,
  createTrackContextResolver,
  repoSlugFromRemote,
} from '@application/pr-review/track-context';

function track(id: string, paths: string[], extra: Partial<Track> = {}): Track {
  return {
    id: id as TrackId,
    name: id,
    status: 'active',
    createdAt: '',
    updatedAt: '',
    repos: paths.map((p) => ({ id: `${id}-${p}`, trackId: id, path: p, createdAt: '' })) as Track['repos'],
    ...extra,
  };
}

function setup(tracks: Track[], globals: { id: string; path: string }[] = [], bindings: Record<string, string> = {}) {
  const remotes: Record<string, string> = {
    '/a/workshop': 'git@github.com:devbdavis/workshop.git',
    '/b/workshop': 'https://github.com/DevBDavis/workshop',
    '/c/other': 'git@github.com:devbdavis/other.git',
  };
  const store = new Map(Object.entries(bindings).map(([k, v]) => [BINDING_KEY_PREFIX + k, v]));
  const settings: SettingsRepository = { get: (k) => store.get(k) ?? null, set: (k, v) => void store.set(k, v) };
  const globalRepos = { findAll: () => globals as GlobalRepo[] } as unknown as GlobalRepoRepository;
  const trackRepo = {
    findAll: () => tracks.map(({ repos: _r, ...t }) => t),
    findById: (id: TrackId) => tracks.find((t) => t.id === id) ?? null,
    // Mirrors the real repo: findAll() leaves `repos` unpopulated.
    findReposByTrack: (id: TrackId) => tracks.find((t) => t.id === id)?.repos ?? [],
  } as unknown as TrackRepository;
  return createTrackContextResolver({ tracks: trackRepo, globalRepos, settings, remoteOf: async (p) => remotes[p] });
}

describe('repoSlugFromRemote', () => {
  it('normalises ssh, https and .git forms', () => {
    expect(repoSlugFromRemote('git@github.com:Owner/Repo.git')).toBe('owner/repo');
    expect(repoSlugFromRemote('https://github.com/owner/repo')).toBe('owner/repo');
    expect(repoSlugFromRemote('ssh://git@git.example.com:2222/owner/repo.git/')).toBe('owner/repo');
    expect(repoSlugFromRemote(undefined)).toBeNull();
  });
});

describe('track context resolver', () => {
  it('auto-picks the only active track holding the repo, ignoring system and archived tracks', async () => {
    const r = setup([
      track('workshop', ['/a/workshop']),
      track('old', ['/b/workshop'], { status: 'archived' }),
      track('PR Reviews', ['/b/workshop'], { label: 'system' }),
      track('elsewhere', ['/c/other']),
    ]);
    const res = await r.resolve('devbdavis', 'workshop');
    expect(res.source).toBe('auto');
    expect(res.track?.id).toBe('workshop');
  });

  it('reports ambiguity when several tracks hold the repo', async () => {
    const res = await setup([track('one', ['/a/workshop']), track('two', ['/b/workshop'])]).resolve('devbdavis', 'workshop');
    expect(res.source).toBe('ambiguous');
    expect(res.track).toBeNull();
    expect(res.candidates.map((c) => c.id)).toEqual(['one', 'two']);
  });

  it('honours an explicit binding on the matching global repo, including none', async () => {
    const tracks = [track('one', ['/a/workshop']), track('two', ['/b/workshop'])];
    const globals = [{ id: 'g1', path: '/a/workshop' }];
    expect((await setup(tracks, globals, { g1: 'two' }).resolve('devbdavis', 'workshop')).track?.id).toBe('two');
    expect((await setup(tracks, globals, { g1: 'none' }).resolve('devbdavis', 'workshop')).source).toBe('none');
  });

  it('falls back to auto when the bound track is gone', async () => {
    const res = await setup([track('one', ['/a/workshop'])], [{ id: 'g1', path: '/a/workshop' }], {
      g1: 'deleted',
    }).resolve('devbdavis', 'workshop');
    expect(res.source).toBe('auto');
  });

  it('ignores a binding to the system track', async () => {
    const tracks = [track('one', ['/a/workshop']), track('sys', [], { label: 'system' })];
    const res = await setup(tracks, [{ id: 'g1', path: '/a/workshop' }], { g1: 'sys' }).resolve('devbdavis', 'workshop');
    expect(res.track?.id).toBe('one');
  });

  it('lists a repo without an origin remote as unmatched', async () => {
    const [b] = await setup([], [{ id: 'g1', path: '/no-remote' }]).listBindings();
    expect(b).toMatchObject({ slug: null, binding: 'auto', source: 'unmatched' });
  });

  it('matches track repos linked by global repo id even without a remote', async () => {
    const t = track('linked', ['/no-remote']);
    t.repos![0].repoId = 'g1' as GlobalRepoId;
    const res = await setup([t], [{ id: 'g1', path: '/a/workshop' }]).resolve('devbdavis', 'workshop');
    expect(res.track?.id).toBe('linked');
  });
});

describe('findLocalClone', () => {
  it('prefers a registered repo, falls back to a track repo, and returns null when none match', async () => {
    const tracks = [track('t', ['/b/workshop'])];
    expect(await setup(tracks, [{ id: 'g1', path: '/a/workshop' }]).findLocalClone('devbdavis', 'workshop')).toBe('/a/workshop');
    expect(await setup(tracks).findLocalClone('DevBDavis', 'workshop')).toBe('/b/workshop');
    expect(await setup(tracks).findLocalClone('devbdavis', 'nope')).toBeNull();
  });
});

describe('composeReviewTrackContext', () => {
  it('returns null when the track has nothing to say', () => {
    expect(composeReviewTrackContext(track('t', []), null)).toBeNull();
    expect(composeReviewTrackContext(track('t', [], { context: 'Use ESM.' }), null)).toContain('Use ESM.');
  });
});
