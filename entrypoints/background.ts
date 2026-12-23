interface SubtitleRequest {
  type: 'fetch-netflix-subtitle';
  url: string;
}

async function fetchSubtitle(url: URL) {
  const response = await fetch(url, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return { error: `Subtitle server returned HTTP ${response.status}` };

  const reader = response.body?.getReader();
  if (!reader) return { error: 'Subtitle response was empty' };

  const decoder = new TextDecoder();
  let xml = '';
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 4 * 1024 * 1024) {
      await reader.cancel();
      return { error: 'Subtitle response exceeded the size limit' };
    }
    xml += decoder.decode(value, { stream: true });
  }
  xml += decoder.decode();
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w.-]+:)?tt(?:\s|>)/.test(xml)) {
    return { error: 'Server response was not TTML' };
  }
  return { xml };
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const request = message as Partial<SubtitleRequest> | null;
    if (request?.type !== 'fetch-netflix-subtitle') return;
    const source = sender.url ? URL.parse(sender.url) : null;
    const target = typeof request.url === 'string' ? URL.parse(request.url) : null;
    if (sender.id !== browser.runtime.id || !source || source.protocol !== 'https:'
      || !['netflix.com', 'www.netflix.com'].includes(source.hostname)
      || !source.pathname.startsWith('/watch/') || !target || target.protocol !== 'https:'
      || !target.hostname.endsWith('.nflxvideo.net') || target.username || target.password
      || target.port || target.pathname !== '/' || !target.searchParams.has('t')) {
      sendResponse({ error: 'Subtitle URL origin is not allowed' });
      return;
    }

    fetchSubtitle(target).then(
      sendResponse,
      () => sendResponse({ error: 'Could not read subtitle response in the background' }),
    );
    return true;
  });
});
