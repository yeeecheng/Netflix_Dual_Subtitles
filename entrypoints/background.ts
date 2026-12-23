import { downloadSubtitle, parseBackgroundSubtitleUrl, subtitleDownloadError } from '../integrations/netflix/subtitle-download';

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!message || typeof message !== 'object'
      || !('type' in message) || message.type !== 'fetch-netflix-subtitle') return;

    const source = sender.url ? URL.parse(sender.url) : null;
    const target = 'url' in message ? parseBackgroundSubtitleUrl(message.url) : null;
    if (sender.id !== browser.runtime.id || !source || source.protocol !== 'https:'
      || !['netflix.com', 'www.netflix.com'].includes(source.hostname)
      || !source.pathname.startsWith('/watch/') || !target) {
      sendResponse(subtitleDownloadError('url'));
      return;
    }

    void downloadSubtitle(target).then(sendResponse);
    return true;
  });
});
