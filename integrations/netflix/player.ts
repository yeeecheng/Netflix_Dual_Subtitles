export interface NetflixTrack {
  language?: string;
  bcp47?: string;
  displayName?: string;
  trackId?: string | number;
  id?: string | number;
  new_track_id?: string | number;
  trackVariant?: string;
  hydrated?: boolean;
  isNoneTrack?: boolean;
  isForcedNarrative?: boolean;
  isImageBased?: boolean;
  languageDescription?: string;
  rawTrackType?: string;
  ttDownloadables?: Record<string, SubtitleDownload>;
  downloadables?: Record<string, SubtitleDownload>;
}

export interface SubtitleDownload {
  isImage?: boolean;
  urls?: Array<{ url?: string }>;
  downloadUrls?: Record<string, string>;
}

export function isDialogueTrack(track: NetflixTrack) {
  return !track.isNoneTrack && !track.isForcedNarrative && !track.isImageBased
    && !/^forced(?:[ _-]?narrative)?$/i.test(track.rawTrackType ?? '');
}

export function trackIdentity(track: NetflixTrack) {
  const id = track.trackId ?? track.id ?? track.new_track_id;
  if (id != null) return 'id:' + id;
  return [
    track.language ?? track.bcp47,
    track.rawTrackType,
    track.trackVariant,
    track.isForcedNarrative,
    track.isNoneTrack,
  ].join('|');
}

interface PlayerApp {
  getAPI?: () => {
    videoPlayer?: {
      getAllPlayerSessionIds?: () => string[];
      getVideoPlayerBySessionId?: (id: string) => {
        getMovieId?: () => string | number;
        getTimedTextTrackList?: () => NetflixTrack[];
        getTimedTextTrack?: () => NetflixTrack | null;
        setTimedTextTrack?: (track: NetflixTrack) => void | Promise<void>;
      };
    };
  };
  getState?: () => {
    videoPlayer?: { cadmiumPlayerRepository?: { playersById?: Record<string, unknown> } };
  };
}

export function getPlayerTracks(episodeId: string) {
  const playerApp = (window as Window & {
    netflix?: { appContext?: { state?: { playerApp?: PlayerApp } } };
  }).netflix?.appContext?.state?.playerApp;
  const api = playerApp?.getAPI?.()?.videoPlayer;
  const sessions = api?.getAllPlayerSessionIds?.() ?? [];
  for (const session of [...sessions].reverse()) {
    const player = api?.getVideoPlayerBySessionId?.(session);
    if (!player || String(player.getMovieId?.() ?? '') !== episodeId) continue;

    const state = playerApp?.getState?.()?.videoPlayer?.cadmiumPlayerRepository?.playersById?.[session];
    const tracks = player.getTimedTextTrackList?.() ?? [];
    return { session, player, state, offTrack: tracks.find((track) => track.isNoneTrack), tracks: tracks.filter(isDialogueTrack) };
  }
}
