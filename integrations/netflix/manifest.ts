import { subtitleLog } from '../../core/subtitle-debug';
import { mergeTracks } from './tracks';
import { isDialogueTrack, trackIdentity, type NetflixTrack } from './player';

function catalogKey(track: NetflixTrack | undefined) {
  if (!track) return;
  return [
    trackIdentity(track), isDialogueTrack(track), track.language, track.bcp47,
    track.displayName, track.languageDescription, track.rawTrackType,
  ].join('|');
}

export function installManifestReader(onTracksReady: (episodeId: string, catalogChanged: boolean) => void) {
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

    const catalogChanged = merged.length !== previous.length
      || merged.some((track, index) => catalogKey(track) !== catalogKey(previous[index]));

    tracksByEpisode.delete(episodeId);
    tracksByEpisode.set(episodeId, merged);

    const oldestEpisode = tracksByEpisode.keys().next().value;

    if (tracksByEpisode.size > 4 && oldestEpisode) {
      tracksByEpisode.delete(oldestEpisode);
    }

    queueMicrotask(() => onTracksReady(episodeId, catalogChanged));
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
