import { subtitleLog } from '../core/subtitle-debug';
import { startSecondarySubtitles } from '../features/subtitles/controller';
import { attachSubtitleMenu } from '../integrations/netflix/subtitle-menu';
import { findPlaybackVideo } from '../integrations/netflix/player-dom';

export default defineContentScript({
  matches: [
    'https://netflix.com/*',
    'https://www.netflix.com/*',
  ],

  main(ctx) {
    const subtitles = startSecondarySubtitles(ctx, findPlaybackVideo);
    subtitleLog('info', 'Menu script started');
    let menu: HTMLElement | null = null;
    let detach: (() => void) | undefined;

    const update = () => {
      subtitles.bindVideo();
      const currentMenu = location.pathname.startsWith('/watch/')
        ? document.querySelector<HTMLElement>('[data-uia="selector-audio-subtitle"]')
        : null;
      if (currentMenu === menu) return;

      detach?.();
      detach = currentMenu ? attachSubtitleMenu(currentMenu, subtitles) : undefined;
      menu = detach ? currentMenu : null;
    };

    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    update();

    ctx.onInvalidated(() => {
      observer.disconnect();
      detach?.();
    });
  },
});
