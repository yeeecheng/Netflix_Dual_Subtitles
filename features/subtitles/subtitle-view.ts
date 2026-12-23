import { subtitleLog } from '../../core/subtitle-debug';
import { readSubtitleStyle, subtitleStyleKey } from '../settings/subtitle-style';

export function createSubtitleView() {
  let video: HTMLVideoElement | null = null;
  let overlay: HTMLDivElement | undefined;
  let notice: HTMLDivElement | undefined;
  let noticeText = '';
  let subtitleStyle = readSubtitleStyle(undefined);
  let styleChanged = false;
  let disposed = false;

  const syncNotice = () => {
    const container = video?.parentElement;
    if (!container || !noticeText) {
      notice?.remove();
      notice = undefined;
      return;
    }
    if (!notice) {
      notice = document.createElement('div');
      notice.setAttribute('role', 'status');
      notice.style.cssText = 'position:absolute;top:3%;right:3%;z-index:2147483647;pointer-events:none;max-width:85%;padding:.45em .75em;color:white;background:#111e;border-radius:.35em;font:16px/1.4 sans-serif;';
    }
    if (notice.parentElement !== container) container.append(notice);
    if (notice.textContent !== noticeText) notice.textContent = noticeText;
  };

  function clearSubtitle() {
    if (overlay) overlay.hidden = true;
  }

  function showSubtitle(text: string, episodeId: string, selection: string) {
    if (!text) {
      clearSubtitle();
      return;
    }
    const wasHidden = overlay?.hidden;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.setAttribute('data-dual-subtitle-overlay', '');
      overlay.style.cssText = 'position:absolute;z-index:2147483647;pointer-events:none;transform:translateX(-50%);white-space:pre-line;text-align:center;color:white;padding:.15em .5em;border-radius:.25em;';
    }

    const playerContainer = video?.parentElement;
    if (!playerContainer) return;
    if (overlay.parentElement !== playerContainer) playerContainer.append(overlay);

    overlay.setAttribute('data-dual-subtitle-episode', episodeId);
    overlay.setAttribute('data-dual-subtitle-selection', selection);
    overlay.hidden = false;
    const changedText = overlay.textContent !== text;
    if (changedText) overlay.textContent = text;
    if (wasHidden || changedText) updateLayout();
  }

  function updateLayout() {
    if (!video || !overlay || overlay.hidden) return;
    const bounds = video.getBoundingClientRect();
    // Netflix's video wrapper establishes the positioning context for timed text.
    const offsetParent = overlay.offsetParent;
    let originX = -window.scrollX;
    let originY = -window.scrollY;
    if (offsetParent) {
      const containerBounds = offsetParent.getBoundingClientRect();
      originX = containerBounds.left + offsetParent.clientLeft - offsetParent.scrollLeft;
      originY = containerBounds.top + offsetParent.clientTop - offsetParent.scrollTop;
    }
    overlay.style.left = `${bounds.left - originX + bounds.width / 2}px`;
    overlay.style.maxWidth = `${bounds.width * 0.85}px`;
    overlay.style.backgroundColor = `rgb(0 0 0 / ${100 - subtitleStyle.backgroundTransparency}%)`;
    overlay.style.fontSize = `${Math.max(14, bounds.height * 0.032) * subtitleStyle.fontScale / 100}px`;
    const top = Math.min(bounds.height * subtitleStyle.verticalPosition / 100,
      Math.max(0, bounds.height - overlay.offsetHeight));
    overlay.style.top = `${bounds.top - originY + top}px`;
  }

  const resizeObserver = new ResizeObserver(updateLayout);

  const onStorageChange: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area !== 'local' || !changes[subtitleStyleKey]) return;
    styleChanged = true;
    subtitleStyle = readSubtitleStyle(changes[subtitleStyleKey].newValue);
    updateLayout();
  };

  browser.storage.onChanged.addListener(onStorageChange);
  void browser.storage.local.get(subtitleStyleKey).then((stored) => {
    if (disposed || styleChanged) return;
    subtitleStyle = readSubtitleStyle(stored[subtitleStyleKey]);
    updateLayout();
  }).catch(() => subtitleLog('warn', 'Could not read subtitle appearance settings'));

  window.addEventListener('resize', updateLayout);
  document.addEventListener('fullscreenchange', updateLayout);
  document.addEventListener('webkitfullscreenchange', updateLayout);

  return {
    showSubtitle,
    clearSubtitle,
    showNotice(text: string) {
      noticeText = text;
      syncNotice();
    },
    bindVideo(next: HTMLVideoElement | null) {
      resizeObserver.disconnect();
      overlay?.remove();
      overlay = undefined;
      video = next;
      syncNotice();
      if (video) resizeObserver.observe(video);
    },
    isSubtitleVisible: () => Boolean(overlay?.isConnected && !overlay.hidden),
    dispose() {
      disposed = true;
      browser.storage.onChanged.removeListener(onStorageChange);
      resizeObserver.disconnect();
      window.removeEventListener('resize', updateLayout);
      document.removeEventListener('fullscreenchange', updateLayout);
      document.removeEventListener('webkitfullscreenchange', updateLayout);
      overlay?.remove();
      notice?.remove();
    },
  };
}
