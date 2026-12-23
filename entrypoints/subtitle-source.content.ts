import { subtitleLog } from '../core/subtitle-debug';
import { downloadSubtitle, parseBackgroundSubtitleUrl, parseSubtitleUrl } from '../core/subtitle-download';
import { getPlayerTracks, isDialogueTrack, trackIdentity,
  type NetflixTrack, type SubtitleDownload } from '../integrations/netflix/player';
import { createTrackPreparation } from '../integrations/netflix/track-preparation';

import {
  subtitleResultEvent, subtitleSelectionEvent, subtitleTracksReadyEvent,
  isSubtitleSelection, type SubtitleResult, type SubtitleResultPayload,
} from '../core/subtitle-events';

function subtitleUrl(download?: SubtitleDownload) {
  if (!download || download.isImage) return undefined;
  const candidates = [
    ...(download.urls ?? []).map(({ url }) => url),
    ...Object.values(download.downloadUrls ?? {}),
  ];
  return candidates.find((candidate) => parseSubtitleUrl(candidate));
}

function hasCcLabel(label: string) {
  return /\(\s*CC\s*\)\s*$/i.test(label.normalize('NFKC'));
}

function isCcTrack(track: NetflixTrack) {
  const type = track.rawTrackType?.replace(/[\s_-]/g, '') ?? '';
  return /^(cc|closedcaptions|sdh)$/i.test(type)
    || hasCcLabel(track.displayName ?? '')
    || hasCcLabel(track.languageDescription ?? '');
}

function trackDownloads(track: NetflixTrack) {
  return { ...track.downloadables, ...track.ttDownloadables };
}

function getTextDownload(track: NetflixTrack) {
  const downloads = trackDownloads(track);
  return subtitleUrl(downloads['imsc1.1']) ??
    Object.entries(downloads)
      .filter(([profile]) => /^(?:imsc|ttml|dfxp|simplesdh)/i.test(profile))
      .map(([, download]) => subtitleUrl(download))
      .find(Boolean);
}

function mergeTracks(previous: NetflixTrack[], incoming: NetflixTrack[]) {
  const merged = new Map(previous.map((track) => [trackIdentity(track), track]));
  for (const track of incoming) {
    const key = trackIdentity(track);
    const earlier = merged.get(key);
    if (!earlier) {
      merged.set(key, track);
      continue;
    }

    const downloads = trackDownloads(earlier);
    for (const [profile, download] of Object.entries(trackDownloads(track))) {
      if (subtitleUrl(download) || !downloads[profile]) downloads[profile] = download;
    }
    merged.set(key, { ...earlier, ...track, ttDownloadables: downloads });
  }
  return [...merged.values()];
}

function getLoadedTrackUrl(state: unknown, trackId: string | number): string | undefined {
  const pending = [{ value: state, depth: 0 }];
  const visited = new WeakSet<object>();
  while (pending.length) {
    const { value, depth } = pending.pop()!;
    if (!value || typeof value !== 'object' || depth > 20 || visited.has(value)
      || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) continue;

    visited.add(value);
    const entry = value as SubtitleDownload & { type?: string; trackId?: string | number };
    if (entry.type === 'timedtext' && String(entry.trackId) === String(trackId)) {
      const url = subtitleUrl(entry);
      if (url) return url;
    }

    for (const field of Object.values(Object.getOwnPropertyDescriptors(value))) {
      if (field.value && typeof field.value === 'object') {
        pending.push({ value: field.value, depth: depth + 1 });
      }
    }
  }
}

export default defineContentScript({
  matches: ['https://netflix.com/*', 'https://www.netflix.com/*'],
  runAt: 'document_start',
  world: 'MAIN',

  main() {
    const parse = JSON.parse;
    const tracksByEpisode = new Map<string, NetflixTrack[]>();
    let activeRequest: AbortController | undefined;
    const prepareTrack = createTrackPreparation();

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

      queueMicrotask(() => {
        if (location.pathname.split('/')[2] === episodeId) {
          window.dispatchEvent(
            new Event(subtitleTracksReadyEvent),
          );
        }
      });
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

      const normalize = (name: string) => name.normalize('NFKC').toLowerCase()
        .replace(/\s/g, '').replace(/\(cc\)$/i, '').replace(/[()]/g, '')
        .replace(/^中文(繁體|簡體)$/, '$1中文').replace(/[語文]$/, '');
      const canonicalLanguage = (code: string) => {
        try {
          return Intl.getCanonicalLocales(code.replace(/_/g, '-'))[0] ?? code;
        } catch {
          return code;
        }
      };
      const locale = document.documentElement.lang;
      const languageNames = new Intl.DisplayNames([!locale || locale === 'zh' ? 'zh-TW' : locale], {
        type: 'language',
        languageDisplay: 'standard',
      });
      const localizedName = (language: string) => {
        try {
          return languageNames.of(canonicalLanguage(language)) ?? '';
        } catch {
          return '';
        }
      };
      const normalizedLabel = normalize(label);
      const preferredCode = preferredLanguage ? canonicalLanguage(preferredLanguage).toLowerCase() : '';
      const prefersCc = hasCcLabel(label);
      const findTracks = (tracks: NetflixTrack[]) => {
        const options = tracks.filter((track) => isDialogueTrack(track) && isCcTrack(track) === prefersCc);
        const trackCode = (track: NetflixTrack) => track.language ?? track.bcp47;
        const codeMatches = preferredCode ? options.filter((track) => {
          const code = trackCode(track);
          return code && canonicalLanguage(code).toLowerCase() === preferredCode;
        }) : [];
        return codeMatches.length ? codeMatches : options.filter((track) => {
          const language = trackCode(track);
          if (!language) return false;
          const canonical = canonicalLanguage(language);
          const [base = canonical] = canonical.split('-');
          const names = [
            track.languageDescription ?? '', track.displayName ?? '',
            localizedName(canonical), language,
          ];

          try {
            const locale = new Intl.Locale(canonical);
            const script = locale.maximize().script;
            if (script) names.push(localizedName(`${base}-${script}`));
            if (!locale.script) names.push(localizedName(base));
          } catch {
            // The name supplied by Netflix still works for nonstandard language codes.
          }
          return names.some((name) => normalize(name) === normalizedLabel);
        });
      };

      let resolvedTrack: NetflixTrack | undefined;
      const send = (result: SubtitleResultPayload) => {
        if (activeRequest !== controller || controller.signal.aborted) return;
        if (result.status !== 'loading') activeRequest = undefined;
        if (location.pathname !== `/watch/${episodeId}`) return;
        window.dispatchEvent(new CustomEvent<SubtitleResult>(subtitleResultEvent, {
          detail: { requestId, episodeId, language: resolvedTrack?.language ?? resolvedTrack?.bcp47, ...result },
        }));
      };

      const manifestTracks = findTracks(tracksByEpisode.get(episodeId) ?? []);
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
              for (const candidate of findTracks(tracksByEpisode.get(episodeId) ?? [])) {
                const url = getTextDownload(candidate);
                if (url) return url;
              }

              const latest = getPlayerTracks(episodeId);
              const trackId = requestedTrack.trackId ?? requestedTrack.id ?? requestedTrack.new_track_id;
              return trackId == null ? undefined : getLoadedTrackUrl(latest?.state, trackId);
            };

            resource = await prepareTrack(episodeId, requestedTrack, getResource, controller.signal, () => {
              send({ status: 'loading' });
            }, log);
            if (controller.signal.aborted) return;
            if (resource) resolvedTrack = requestedTrack;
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
              send({ status: 'error', reason: 'language-unavailable', error: 'Selected subtitle language is unavailable for this video' });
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
