import { isSubtitleXml, parseBackgroundSubtitleUrl } from './subtitle-download';

export const subtitleSelectionEvent = 'netflix-dual-subtitles:select';
export const subtitleResultEvent = 'netflix-dual-subtitles:result';
export const subtitleTracksReadyEvent = 'netflix-dual-subtitles:tracks-ready';

export interface SubtitleSelection {
  requestId: number;
  episodeId: string | undefined;
  label: string;
  language?: string;
}

export interface SubtitleResult {
  requestId: number;
  episodeId: string;
  language?: string;
  xml?: string;
  error?: string;
  fallbackUrl?: string;
  tracksPending?: boolean;
  trackWithoutUrl?: boolean;
  unsupportedProfile?: boolean;
  languageUnavailable?: boolean;
  loading?: boolean;
}

function hasRequestId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isEpisodeId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && /^[0-9]+$/.test(value);
}

export function isSubtitleSelection(value: unknown): value is SubtitleSelection {
  if (!value || typeof value !== 'object') return false;
  const { requestId, label, language, episodeId } = value as Partial<SubtitleSelection>;
  return hasRequestId(requestId) && typeof label === 'string'
    && (language === undefined || typeof language === 'string')
    && (label === '' || label.trim().length > 0)
    && (label === '' ? episodeId === undefined || isEpisodeId(episodeId) : isEpisodeId(episodeId));
}

export function isSubtitleResult(value: unknown): value is SubtitleResult {
  if (!value || typeof value !== 'object') return false;
  const { requestId, episodeId, language, xml, error, fallbackUrl, loading,
    tracksPending, trackWithoutUrl, unsupportedProfile, languageUnavailable } = value as Partial<SubtitleResult>;
  if (!hasRequestId(requestId) || !isEpisodeId(episodeId)
    || (language !== undefined && typeof language !== 'string')
    || (error !== undefined && typeof error !== 'string')
    || ![loading, tracksPending, trackWithoutUrl, unsupportedProfile, languageUnavailable]
      .every((flag) => flag === undefined || typeof flag === 'boolean')) return false;

  const failed = error !== undefined || tracksPending || trackWithoutUrl || unsupportedProfile || languageUnavailable;
  if (loading) return xml === undefined && fallbackUrl === undefined && !failed;
  if (xml !== undefined) return isSubtitleXml(xml) && fallbackUrl === undefined && !failed;
  if (fallbackUrl !== undefined) return Boolean(parseBackgroundSubtitleUrl(fallbackUrl)) && !failed;
  return Boolean(failed);
}
