export function subtitleDebugEnabled() {
  try {
    return sessionStorage.getItem('netflixDualSubtitlesDebug') === '1';
  } catch {
    return false;
  }
}

export function subtitleLog(level: 'info' | 'warn', message: string, ...details: unknown[]) {
  if (subtitleDebugEnabled()) console[level](`[Dual Subtitles] ${message}`, ...details);
}
