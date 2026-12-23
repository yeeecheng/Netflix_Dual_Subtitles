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
