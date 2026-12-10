import { Router } from 'express';
import type { GlobalRepoId, TrackId } from '@foundation/types';
import type { GlobalRepoRepository, SettingsRepository } from '@domain/repo/repository';
import type { TrackRepository } from '@domain/track/repository';
import { BINDING_KEY_PREFIX, isEligibleTrack, type TrackContextResolver } from '@application/pr-review/track-context.js';

export interface PrReviewTrackRouterDeps {
  resolver: TrackContextResolver;
  globalRepos: GlobalRepoRepository;
  tracks: TrackRepository;
  settings: SettingsRepository;
}

/** Which track's context PR reviews of each registered repo carry ('auto' | 'none' | trackId). */
export function createPrReviewTrackRouter({ resolver, globalRepos, tracks, settings }: PrReviewTrackRouterDeps): Router {
  const router = Router();

  router.get('/settings/pr-review/track-bindings', async (_req, res) => {
    res.json(await resolver.listBindings());
  });

  router.put('/settings/pr-review/track-bindings/:repoId', (req, res) => {
    const repoId = req.params.repoId as GlobalRepoId;
    if (!globalRepos.findById(repoId)) {
      res.status(404).json({ error: 'Repo not found' });
      return;
    }
    const binding = req.body?.binding;
    if (typeof binding !== 'string' || (binding !== 'auto' && binding !== 'none' && !isEligibleTrack(tracks.findById(binding as TrackId)))) {
      res.status(400).json({ error: "binding must be 'auto', 'none', or the id of an active, non-system track" });
      return;
    }
    settings.set(BINDING_KEY_PREFIX + repoId, binding === 'auto' ? '' : binding);
    res.json({ repoId, binding });
  });

  return router;
}
