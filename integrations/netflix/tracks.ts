import { parseSubtitleUrl } from './subtitle-download';
import { isDialogueTrack, trackIdentity, type NetflixTrack, type SubtitleDownload } from './player';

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

export function trackDownloads(track: NetflixTrack) {
  return { ...track.downloadables, ...track.ttDownloadables };
}

export function getTextDownload(track: NetflixTrack) {
  const downloads = trackDownloads(track);
  return subtitleUrl(downloads['imsc1.1']) ??
    Object.entries(downloads)
      .filter(([profile]) => /^(?:imsc|ttml|dfxp|simplesdh)/i.test(profile))
      .map(([, download]) => subtitleUrl(download))
      .find(Boolean);
}

export function mergeTracks(previous: NetflixTrack[], incoming: NetflixTrack[]) {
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

export function getLoadedTrackUrl(state: unknown, trackId: string | number): string | undefined {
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

export function createTrackMatcher(label: string, preferredLanguage: string | undefined, locale: string) {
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
  return (tracks: readonly NetflixTrack[]) => {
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
}
