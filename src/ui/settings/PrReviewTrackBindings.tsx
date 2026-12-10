import { useCallback, useEffect, useState } from 'react';

interface TrackRef {
  id: string;
  name: string;
}

interface Binding {
  repoId: string;
  slug: string | null;
  binding: string;
  candidates: TrackRef[];
  effective: TrackRef | null;
  source: 'bound' | 'auto' | 'none' | 'ambiguous' | 'unmatched';
}

interface RepoInfo {
  id: string;
  path: string;
  name: string;
}

function tildeify(p: string): string {
  const match = p.match(/^\/(?:Users|home)\/[^/]+/);
  if (match) return '~' + p.slice(match[0].length);
  return p;
}

function Hint({ b }: { b: Binding }) {
  if (b.slug === null) return <span className="text-gray-500">No origin remote</span>;
  switch (b.source) {
    case 'bound':
    case 'auto':
      return (
        <span className="text-green-400">
          → {b.effective?.name}
          {b.source === 'auto' && ' (auto)'}
        </span>
      );
    case 'ambiguous':
      return (
        <span className="text-amber-400">
          In {b.candidates.length} tracks ({b.candidates.map((c) => c.name).join(', ')}) — pick one
        </span>
      );
    case 'unmatched':
      return <span className="text-gray-500">Not in any track</span>;
    default:
      return <span className="text-gray-500">No track context</span>;
  }
}

export function PrReviewTrackBindings() {
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [repos, setRepos] = useState<RepoInfo[]>([]);
  const [tracks, setTracks] = useState<TrackRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [bRes, rRes, tRes] = await Promise.all([
        fetch('/api/settings/pr-review/track-bindings'),
        fetch('/api/repos'),
        fetch('/api/tracks'),
      ]);
      if (bRes.ok) setBindings(await bRes.json());
      if (rRes.ok) setRepos(await rRes.json());
      if (tRes.ok) {
        const all: Array<TrackRef & { status: string; label?: string }> = await tRes.json();
        setTracks(all.filter((t) => t.status === 'active' && t.label !== 'system'));
      }
    } catch (err) {
      console.error('Failed to load track bindings:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function change(repoId: string, binding: string) {
    setError('');
    const res = await fetch(`/api/settings/pr-review/track-bindings/${repoId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ binding }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error || 'Failed to save binding');
    }
    await load();
  }

  if (loading) return <p className="text-xs text-gray-500">Loading track bindings...</p>;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold text-gray-200">PR review track context</h2>
        <p className="text-xs text-gray-500">
          Reviews of a repo carry the chosen track's context and vault notes. Auto uses the one
          track that holds the repo.
        </p>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {bindings.length === 0 ? (
        <p className="text-xs text-gray-600 italic">No global repos registered.</p>
      ) : (
        <ul className="space-y-3">
          {bindings.map((b) => {
            const repo = repos.find((r) => r.id === b.repoId);
            return (
              <li
                key={b.repoId}
                className="flex flex-col md:flex-row md:items-center md:justify-between gap-1 md:gap-4"
              >
                <div className="min-w-0">
                  <div className="font-mono text-xs text-gray-400 truncate">
                    {repo ? tildeify(repo.path) : b.repoId}
                  </div>
                  {b.slug && <div className="font-mono text-[10px] text-gray-600">{b.slug}</div>}
                </div>
                <div className="flex items-center gap-2 text-xs shrink-0">
                  <Hint b={b} />
                  <select
                    aria-label={`Track context for ${repo?.name ?? b.repoId}`}
                    value={b.binding}
                    disabled={b.slug === null}
                    onChange={(e) => change(b.repoId, e.target.value)}
                    className="px-2 py-1 bg-gray-800 border border-gray-700 rounded text-xs disabled:opacity-50"
                  >
                    <option value="auto">Auto</option>
                    <option value="none">None</option>
                    {tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
