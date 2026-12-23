import { subtitleLog } from '../core/subtitle-debug';
import { downloadSubtitle, parseBackgroundSubtitleUrl, parseSubtitleUrl } from '../integrations/netflix/subtitle-download';
import { installManifestReader } from '../integrations/netflix/manifest';
import { getPlayerTracks, type NetflixTrack } from '../integrations/netflix/player';
import { createTrackMatcher, getLoadedTrackUrl, getTextDownload, trackDownloads } from '../integrations/netflix/tracks';
import { createTrackPreparation } from '../integrations/netflix/track-preparation';

import {
  subtitleResultEvent, subtitleSelectionEvent, subtitleTracksReadyEvent,
  isSubtitleSelection, type SubtitleResult, type SubtitleResultPayload,
} from '../features/subtitles/events';

export default defineContentScript({
  matches: ['https://netflix.com/*', 'https://www.netflix.com/*'],
  runAt: 'document_start',
  world: 'MAIN',

  main() {
    const getManifestTracks = installManifestReader((episodeId, catalogChanged) => {
      if (location.pathname === `/watch/${episodeId}`) {
        window.dispatchEvent(new CustomEvent(subtitleTracksReadyEvent, {
          detail: { episodeId, catalogChanged },
        }));
      }
    });
    let activeRequest: AbortController | undefined;
    const prepareTrack = createTrackPreparation();

    subtitleLog('info', 'Subtitle source script started');

    window.addEventListener(subtitleSelectionEvent, async (event) => {
      const detail: unknown = (event as CustomEvent<unknown>).detail;
      if (!isSubtitleSelection(detail)) return;
      const { label, language: preferredLanguage, requestId, episodeId } = detail;
      if (label && (!episodeId || location.pathname !== `/watch/${episodeId}`)) return;
      activeRequest?.abort();
      activeRequest = undefined;
      if (!label || !episodeId) return;
      const controller = new AbortController();
      activeRequest = controller;
      const log = (stage: string, status?: Record<string, unknown>) => {
        subtitleLog('info', stage, { requestId, episodeId, label, ...status });
      };

      const findTracks = createTrackMatcher(label, preferredLanguage, document.documentElement.lang);
      let resolvedTrack: NetflixTrack | undefined;
      const send = (result: SubtitleResultPayload) => {
        if (activeRequest !== controller || controller.signal.aborted) return;
        if (result.status !== 'loading') activeRequest = undefined;
        if (location.pathname !== `/watch/${episodeId}`) return;
        window.dispatchEvent(new CustomEvent<SubtitleResult>(subtitleResultEvent, {
          detail: { requestId, episodeId, language: resolvedTrack?.language ?? resolvedTrack?.bcp47, ...result },
        }));
      };

      const manifestTracks = findTracks(getManifestTracks(episodeId));
      log('Checked playback metadata for subtitle tracks', {
        matches: manifestTracks.length,
        candidates: manifestTracks.map((track) => ({
          language: track.language ?? track.bcp47,
          type: track.rawTrackType,
          variant: track.trackVariant,
          hasTextUrl: Boolean(getTextDownload(track)),
        })),
      });
      let resource: string | undefined;
      for (const track of manifestTracks) {
        resource = getTextDownload(track);
        if (resource) {
          resolvedTrack = track;
          break;
        }
      }
      if (!resource) {
        let stage = 'reading playback session';
        try {
          const session = getPlayerTracks(episodeId);
          const playerTracks = findTracks(session?.tracks ?? []);
          log('Checked the player for subtitle tracks', {
            sessionFound: Boolean(session), matches: playerTracks.length,
          });
          stage = 'reading subtitle URL';
          for (const track of playerTracks) {
            const trackId = track.trackId ?? track.id ?? track.new_track_id;
            resource = getTextDownload(track) ??
              (trackId != null ? getLoadedTrackUrl(session?.state, trackId) : undefined);
            if (resource) {
              resolvedTrack = track;
              break;
            }
          }
          const requestedTrack = playerTracks[0];
          if (!resource && requestedTrack) {
            stage = 'asking player to prepare the subtitle track';
            const getResource = () => {
              for (const candidate of findTracks(getManifestTracks(episodeId))) {
                const url = getTextDownload(candidate);
                if (url) return url;
              }

              const latest = getPlayerTracks(episodeId);
              const trackId = requestedTrack.trackId ?? requestedTrack.id ?? requestedTrack.new_track_id;
              return trackId == null ? undefined : getLoadedTrackUrl(latest?.state, trackId);
            };

            const preparation = await prepareTrack(episodeId, requestedTrack, getResource, controller.signal, () => {
              send({ status: 'loading' });
            }, log);
            if (controller.signal.aborted) return;
            if (preparation.status === 'pending') {
              send({ status: 'pending', reason: 'tracks-unavailable', error: 'Waiting for the current player operation' });
              return;
            }
            if (preparation.status === 'ready') {
              resource = preparation.url;
              resolvedTrack = requestedTrack;
            }
          }
          if (!resource) {
            const availableProfiles = manifestTracks.flatMap((track) =>
              Object.entries(trackDownloads(track)).filter(([, download]) =>
                download.urls?.some(({ url }) => Boolean(url)) ||
                Object.values(download.downloadUrls ?? {}).some(Boolean),
              ).map(([profile]) => profile),
            );
            const trackWithoutUrl = manifestTracks.length > 0 || playerTracks.length > 0;
            if (!trackWithoutUrl && session?.tracks.length) {
              send({
                status: 'pending',
                reason: 'language-not-listed',
                error: 'Selected subtitle language is not in the current track list',
              });
              return;
            }
            if (availableProfiles.length) {
              send({
                status: 'error',
                reason: 'unsupported-format',
                error: `No usable text subtitle resource (profiles: ${availableProfiles.join(', ')})`,
              });
              return;
            }
            const error = trackWithoutUrl
              ? (manifestTracks.some((track) => track.hydrated === false)
                ? 'Track is listed, but its URL is pending'
                : 'Found the track, but Netflix has not provided a URL')
              : 'No matching text subtitle track available yet';
            if (requestedTrack) {
              send({ status: 'error', reason: 'resource-unavailable', error });
            } else {
              send({ status: 'pending', reason: trackWithoutUrl ? 'resource-unavailable' : 'tracks-unavailable', error });
            }
            return;
          }
        } catch (error) {
          log('Secondary subtitles are temporarily unavailable', {
            stage,
            errorName: error instanceof Error ? error.name : undefined,
          });
          send({ status: 'pending', reason: 'tracks-unavailable', error: `Secondary subtitles are temporarily unavailable (${stage})` });
          return;
        }
      }

      if (controller.signal.aborted) return;
      const url = parseSubtitleUrl(resource);
      if (!url) {
        send({ status: 'error', reason: 'download-failed', error: 'Unexpected subtitle origin' });
        return;
      }
      log('Received subtitle URL. Starting download', {
        language: resolvedTrack?.language ?? resolvedTrack?.bcp47,
        trackType: resolvedTrack?.rawTrackType,
        trackVariant: resolvedTrack?.trackVariant,
      });
      send({ status: 'loading' });
      const result = await downloadSubtitle(url, controller.signal);
      if ('xml' in result) {
        send({ status: 'success', xml: result.xml });
      } else if (result.code === 'network' && parseBackgroundSubtitleUrl(resource)) {
        send({ status: 'fallback', fallbackUrl: resource });
      } else {
        send({ status: 'error', reason: 'download-failed', error: result.error });
      }
    });
  },
});
