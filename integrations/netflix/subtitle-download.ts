const maxSubtitleBytes = 4 * 1024 * 1024;
const downloadTimeoutMs = 8000;

const downloadErrors = {
  url: 'Subtitle URL origin is not allowed',
  network: 'Could not read subtitle response',
  timeout: 'Subtitle download timed out',
  aborted: 'Subtitle download canceled',
  http: 'Subtitle server returned an HTTP error',
  size: 'Subtitle response exceeded the size limit',
  format: 'Subtitle response was not TTML',
} as const;

type DownloadErrorCode = keyof typeof downloadErrors;

export type SubtitleDownloadResult =
  | { xml: string }
  | { code: DownloadErrorCode; error: string };

export function subtitleDownloadError(code: DownloadErrorCode, error: string = downloadErrors[code]) {
  return { code, error };
}

export function parseSubtitleUrl(value: unknown) {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  return url?.protocol === 'https:' && url.hostname.endsWith('.nflxvideo.net')
    && !url.username && !url.password && !url.port ? url : null;
}

// The privileged background request is limited to the CDN subtitle endpoint.
export function parseBackgroundSubtitleUrl(value: unknown) {
  const url = parseSubtitleUrl(value);
  return url?.pathname === '/' && Boolean(url.searchParams.get('t')) ? url : null;
}

function hasTtmlRoot(xml: string) {
  return /^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w.-]+:)?tt(?:\s|\/?>)/.test(xml);
}

export function isSubtitleXml(value: unknown): value is string {
  return typeof value === 'string' && value.length <= maxSubtitleBytes
    && hasTtmlRoot(value) && new TextEncoder().encode(value).byteLength <= maxSubtitleBytes;
}

export function isSubtitleDownloadResult(value: unknown): value is SubtitleDownloadResult {
  if (!value || typeof value !== 'object') return false;
  if ('xml' in value) return isSubtitleXml(value.xml);
  return 'error' in value && typeof value.error === 'string'
    && 'code' in value && typeof value.code === 'string' && Object.hasOwn(downloadErrors, value.code);
}

export async function downloadSubtitle(url: URL, signal?: AbortSignal): Promise<SubtitleDownloadResult> {
  if (!parseSubtitleUrl(url.href)) return subtitleDownloadError('url');

  const timeout = AbortSignal.timeout(downloadTimeoutMs);
  const downloadSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: downloadSignal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return subtitleDownloadError('http', `Subtitle server returned HTTP ${response.status}`);
    }

    const reader = response.body?.getReader();
    if (!reader) return subtitleDownloadError('format');

    const decoder = new TextDecoder();
    let bytes = 0;
    let xml = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxSubtitleBytes) {
          void reader.cancel().catch(() => {});
          return subtitleDownloadError('size');
        }
        xml += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
    xml += decoder.decode();
    return hasTtmlRoot(xml) ? { xml } : subtitleDownloadError('format');
  } catch {
    if (signal?.aborted) return subtitleDownloadError('aborted');
    if (timeout.aborted) return subtitleDownloadError('timeout');
    return subtitleDownloadError('network');
  }
}
