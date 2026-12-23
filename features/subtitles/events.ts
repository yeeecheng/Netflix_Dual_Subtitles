import { isSubtitleXml, parseBackgroundSubtitleUrl } from '../../integrations/netflix/subtitle-download';

export const subtitleSelectionEvent = 'netflix-dual-subtitles:select';
export const subtitleResultEvent = 'netflix-dual-subtitles:result';
export const subtitleTracksReadyEvent = 'netflix-dual-subtitles:tracks-ready';

export interface SubtitleSelection {
  requestId: number;
  episodeId: string | undefined;
  label: string;
  language?: string;
}

const pendingReasons = ['tracks-unavailable', 'resource-unavailable'] as const;
const errorReasons = ['language-unavailable', 'unsupported-format', 'resource-unavailable', 'download-failed'] as const;

export type SubtitleResultPayload =
  | { status: 'loading' }
  | { status: 'success'; xml: string }
  | { status: 'fallback'; fallbackUrl: string }
  | { status: 'pending'; reason: typeof pendingReasons[number]; error: string }
  | { status: 'error'; reason: typeof errorReasons[number]; error: string };

export type SubtitleResult = SubtitleResultPayload & {
  requestId: number;
  episodeId: string;
  language?: string;
};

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
  const { requestId, episodeId, language, status, xml, fallbackUrl, reason, error } =
    value as Record<string, unknown>;
  if (!hasRequestId(requestId) || !isEpisodeId(episodeId)
    || (language !== undefined && typeof language !== 'string')) return false;

  switch (status) {
    case 'loading':
      return xml === undefined && fallbackUrl === undefined && reason === undefined && error === undefined;
    case 'success':
      return fallbackUrl === undefined && reason === undefined && error === undefined && isSubtitleXml(xml);
    case 'fallback':
      return xml === undefined && reason === undefined && error === undefined
        && Boolean(parseBackgroundSubtitleUrl(fallbackUrl));
    case 'pending':
    case 'error':
      return xml === undefined && fallbackUrl === undefined && typeof error === 'string'
        && (status === 'pending' ? pendingReasons : errorReasons).some((allowed) => reason === allowed);
    default:
      return false;
  }
}
