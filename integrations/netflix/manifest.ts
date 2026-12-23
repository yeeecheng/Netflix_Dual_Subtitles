import { subtitleLog } from '../../core/subtitle-debug';
import { mergeTracks } from './tracks';
import type { NetflixTrack } from './player';

export function installManifestReader(onTracksReady: (episodeId: string) => void) {
  const parse = JSON.parse;
  const tracksByEpisode = new Map<string, NetflixTrack[]>();

  const inspectManifest = (value: unknown) => {
    if (!value || typeof value !== 'object') return;

    const result = (
      value as {
        result?: {
          movieId?: string | number;
          timedtexttracks?: NetflixTrack[];
          textTracks?: NetflixTrack[];
        };
      }
    ).result;

    const tracks = result?.timedtexttracks ?? result?.textTracks;

    if (!Array.isArray(tracks)) return;

    const episodeId = String(result?.movieId ?? '');

    if (!episodeId) return;

    const previous = tracksByEpisode.get(episodeId) ?? [];
    const merged = mergeTracks(previous, tracks);

    tracksByEpisode.delete(episodeId);
    tracksByEpisode.set(episodeId, merged);

    const oldestEpisode = tracksByEpisode.keys().next().value;

    if (tracksByEpisode.size > 4 && oldestEpisode) {
      tracksByEpisode.delete(oldestEpisode);
    }

    queueMicrotask(() => onTracksReady(episodeId));
  };

  JSON.parse = function (...args: Parameters<typeof JSON.parse>) {
    const value = parse.apply(JSON, args);

    try {
      inspectManifest(value);
    } catch (error) {
      try {
        subtitleLog('warn', 'Manifest inspection failed', {
          error: String(error),
        });
      } catch {
        // Logging must not interfere with Netflix.
      }
    }

    return value;
  };

  return (episodeId: string): readonly NetflixTrack[] => tracksByEpisode.get(episodeId) ?? [];
}
