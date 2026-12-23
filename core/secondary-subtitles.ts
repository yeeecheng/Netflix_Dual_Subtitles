import { isSubtitleDownloadResult } from './subtitle-download';
import { subtitleDebugEnabled, subtitleLog } from './subtitle-debug';
import {
  subtitleResultEvent, subtitleSelectionEvent, subtitleTracksReadyEvent,
  isSubtitleResult, type SubtitleSelection,
} from './subtitle-events';
import { createSubtitleView } from './subtitle-view';
import { parseTtml, type SubtitleCue } from './ttml';

interface SubtitleChoice {
  id: string;
  label: string;
  language?: string;
}

interface SubtitleLoad {
  choice: SubtitleChoice;
  savePreference: boolean;
  attempts: number;
  waitingForTracks?: boolean;
}

export function startSecondarySubtitles(ctx: {
  onInvalidated: (callback: () => void) => void;
}) {
  const view = createSubtitleView();
  let cues: SubtitleCue[] = [];
  let video: HTMLVideoElement | null = null;
  let noticeText = '';
  let hasActiveCue = false;
  let noticeTimer: number | undefined;
  let selectedPath = location.pathname;
  let unavailablePreferenceId: string | undefined;
  let requestId = 0;
  let loadTimer: number | undefined;
  let cueTimer: number | undefined;
  let load: SubtitleLoad | undefined;
  let selected = '';
  let preference: SubtitleChoice = { id: '', label: '' };
  let preferenceChanged = false;
  let disposed = false;
  const preferenceKey = 'secondarySubtitlePreference';
  const cache = new Map<string, { cues: SubtitleCue[]; language?: string }>();
  const listeners = new Set<() => void>();

  const setNotice = (text: string, dismiss = false) => {
    window.clearTimeout(noticeTimer);
    noticeText = text;
    view.showNotice(text);
    listeners.forEach((listener) => listener());
    if (dismiss) noticeTimer = window.setTimeout(() => setNotice(''), 5500);
  };

  const show = (id: string, nextCues: SubtitleCue[]) => {
    cues = nextCues;
    selected = id;
    hasActiveCue = false;
    view.clearSubtitle();
    renderSubtitle();
    listeners.forEach((listener) => listener());
  };

  const remember = (choice: SubtitleChoice) => {
    preference = choice;
    preferenceChanged = true;
    void browser.storage.local.set({ [preferenceKey]: choice }).catch(() => {
      subtitleLog('warn', 'Could not save language preference');
    });
  };

  const sendRequest = (choice?: SubtitleChoice) => {
    const detail = {
      label: choice?.label ?? '',
      language: choice?.language,
      requestId: ++requestId,
      episodeId: selectedPath.startsWith('/watch/') ? selectedPath.split('/')[2] : undefined,
    };
    if (choice) subtitleLog('info', 'Looking up subtitles', detail);
    window.dispatchEvent(new CustomEvent<SubtitleSelection>(subtitleSelectionEvent, { detail }));
  };

  const cancelLoad = () => {
    window.clearTimeout(loadTimer);
    load = undefined;
    sendRequest();
  };

  const requestTrack = (current: SubtitleLoad) => {
    current.waitingForTracks = false;
    current.attempts++;
    loadTimer = window.setTimeout(() => {
      const timedOutRequest = requestId;
      cancelLoad();
      setNotice(browser.i18n.getMessage('loadTimeout'), true);
      subtitleLog('warn', 'Subtitle request timed out. Keeping the previous selection', {
        requestId: timedOutRequest, label: current.choice.label,
      });
    }, 15000);
    sendRequest(current.choice);
  };

  const loadChoice = (choice: SubtitleChoice, savePreference: boolean) => {
    window.clearTimeout(loadTimer);
    load = undefined;

    const cached = cache.get(choice.id);
    if (!choice.id || cached) {
      sendRequest();
      setNotice('');
      if (savePreference) remember({ ...choice, language: cached?.language });
      show(choice.id, cached?.cues ?? []);
      if (savePreference) {
        subtitleLog('info', cached ? 'Using cached subtitles for this episode' : 'Secondary subtitles turned off', {
          requestId, label: choice.label, cueCount: cached?.cues.length ?? 0,
          playbackTime: video?.currentTime, hasActiveCue,
        });
      }
      return;
    }

    const current: SubtitleLoad = { choice, savePreference, attempts: 0 };
    load = current;
    setNotice(savePreference ? browser.i18n.getMessage('loading', choice.label) : '');
    requestTrack(current);
  };

  const restorePreference = () => {

    if(disposed) return;
    if(!preference.id) return;
    if(selected || load) return;
    if(unavailablePreferenceId == preference.id) return;
    if(!video?.isConnected) return
    if(video.readyState < HTMLMediaElement.HAVE_METADATA) return;
    if(!selectedPath.startsWith('/watch/')) return;

    loadChoice(preference, false);
    
  };

  const updateEpisode = (restore = true) => {
    if (location.pathname === selectedPath) return;
    selectedPath = location.pathname;
    unavailablePreferenceId = undefined;
    cache.clear();
    loadChoice({ id: '', label: '' }, false);
    if (restore) restorePreference();
  };

  const onTracksReady = () => {
    updateEpisode();
    if (load?.waitingForTracks) {
      window.clearTimeout(loadTimer);
      requestTrack(load);
    } else {
      restorePreference();
    }
  };

  const select = (id: string, label: string) => {
    updateEpisode(false);
    unavailablePreferenceId = undefined;
    subtitleLog('info', 'Secondary subtitle option selected', {
      requestId: requestId + 1, episodeId: selectedPath.split('/')[2],
      label, previousSelection: selected || 'Off', playbackTime: video?.currentTime,
    });
    loadChoice({ id, label }, true);
  };

  const onResult = async (event: Event) => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    const current = load;
    if (!current || !isSubtitleResult(detail) || detail.requestId !== requestId ||
      selectedPath !== `/watch/${detail.episodeId}` || location.pathname !== selectedPath) return;
    if (detail.status === 'loading') {
      setNotice(browser.i18n.getMessage('loading', current.choice.label));
      return;
    }
    let xml = detail.status === 'success' ? detail.xml : undefined;
    let error = detail.status === 'pending' || detail.status === 'error' ? detail.error : undefined;
    if (detail.status === 'fallback') {
      subtitleLog('info', 'Retrying download in the extension background', { requestId: detail.requestId });
      try {
        const response: unknown = await browser.runtime.sendMessage({
          type: 'fetch-netflix-subtitle',
          url: detail.fallbackUrl,
        });
        if (load !== current || detail.requestId !== requestId || location.pathname !== selectedPath) return;
        if (isSubtitleDownloadResult(response)) {
          if ('xml' in response) xml = response.xml;
          else error = response.error;
        } else {
          error = 'Invalid response from the background subtitle service';
        }
      } catch {
        error = 'Background subtitle service unavailable. Reload the extension';
      }
    }

    if (load !== current || detail.requestId !== requestId || location.pathname !== selectedPath) return;
    window.clearTimeout(loadTimer);
    const parsed = xml ? parseTtml(xml) : [];
    if (parsed.length) {
      load = undefined;
      setNotice('');
      const language = detail.language ?? current.choice.language;
      cache.set(current.choice.id, { cues: parsed, language });
      if (current.savePreference) remember({ ...current.choice, language });
      show(current.choice.id, parsed);
      if (subtitleDebugEnabled()) {
        const playbackTime = video?.currentTime;
        let firstCue = Infinity;
        let lastCueEnd = -Infinity;
        let nextCue = Infinity;
        for (const cue of parsed) {
          firstCue = Math.min(firstCue, cue.start);
          lastCueEnd = Math.max(lastCueEnd, cue.end);
          if (playbackTime !== undefined && cue.start > playbackTime) nextCue = Math.min(nextCue, cue.start);
        }
        subtitleLog('info', 'Parsed and applied secondary subtitles', {
          requestId: detail.requestId, label: current.choice.label, language,
          cueCount: parsed.length, playbackTime, firstCue, lastCueEnd,
          nextCue: Number.isFinite(nextCue) ? nextCue : undefined,
          hasActiveCue, overlayVisible: view.isSubtitleVisible(),
        });
      }
    } else if (detail.status === 'pending' && current.attempts < 5) {
      current.waitingForTracks = true;
      subtitleLog('info', 'Subtitle tracks are pending. Waiting to retry', {
        requestId: detail.requestId, label: current.choice.label, attempt: current.attempts,
      });
      loadTimer = window.setTimeout(() => {
        if (load === current && location.pathname === selectedPath) requestTrack(current);
      }, 1000);
    } else {
      load = undefined;
      let message = browser.i18n.getMessage('loadFailed');
      const reason = detail.status === 'pending' || detail.status === 'error' ? detail.reason : undefined;
      if (reason === 'language-unavailable') {
        if (!current.savePreference) {
          unavailablePreferenceId = current.choice.id;
          show('', []);
        }
        message = browser.i18n.getMessage('languageUnavailable', current.choice.label);
      } else if (reason === 'unsupported-format') {
        message = browser.i18n.getMessage('formatUnavailable', current.choice.label);
      } else if (reason === 'resource-unavailable') {
        message = browser.i18n.getMessage('fileUnavailable', current.choice.label);
      } else if (reason === 'tracks-unavailable') {
        message = browser.i18n.getMessage('trackUnavailable', current.choice.label);
      }
      setNotice(message, true);
      subtitleLog('warn', 'Could not switch secondary subtitles', {
        requestId: detail.requestId, label: current.choice.label,
        reason: error ?? 'No usable TTML cues',
        playbackTime: video?.currentTime, activeSelection: selected || 'Off',
      });
    }
  };

  window.addEventListener(subtitleResultEvent, onResult);
  window.addEventListener(subtitleTracksReadyEvent, onTracksReady);

  function renderSubtitle() {
    window.clearTimeout(cueTimer);
    if (location.pathname !== selectedPath) {
      updateEpisode();
      return;
    }
    if (!video || !cues.length) return;
    const time = video.currentTime;
    const lines: string[] = [];
    let nextBoundary = Infinity;
    for (const cue of cues) {
      if (cue.start > time) {
        nextBoundary = Math.min(nextBoundary, cue.start);
      } else if (cue.end > time) {
        lines.push(cue.text);
        nextBoundary = Math.min(nextBoundary, cue.end);
      }
    }

    // timeupdate is a fallback when playback stalls or a browser delays the timer.
    if (!video.paused && !video.seeking && !video.ended && video.readyState >= 3
      && video.playbackRate > 0 && Number.isFinite(nextBoundary)) {
      const delay = (nextBoundary - time) * 1000 / video.playbackRate;
      cueTimer = window.setTimeout(renderSubtitle, Math.max(16, Math.ceil(delay)));
    }

    const text = lines.join('\n');
    if (Boolean(text) !== hasActiveCue) {
      hasActiveCue = Boolean(text);
      listeners.forEach((listener) => listener());
    }
    view.showSubtitle(text, selectedPath.split('/')[2] ?? '', selected);
  }

  const playbackEvents = [
    'timeupdate', 'seeking', 'seeked', 'play', 'playing', 'pause',
    'ratechange', 'waiting', 'ended', 'loadedmetadata',
  ];

  const bindVideo = () => {
    updateEpisode();
    let next: HTMLVideoElement | null = null;
    if (location.pathname.startsWith('/watch/')) {
      const videos = [...document.querySelectorAll('video')];
      next = videos[0] ?? null;
      if (videos.length > 1) {
        const visible = videos.filter((element) => element.getClientRects().length > 0);
        next = visible.find((element) =>
          element.parentElement?.querySelector('.player-timedtext:not([data-dual-subtitle-snapshot])'),
        ) ?? visible.reduce<HTMLVideoElement | null>((largest, candidate) =>
          !largest || candidate.offsetWidth * candidate.offsetHeight > largest.offsetWidth * largest.offsetHeight
            ? candidate : largest,
        null) ?? next;
      }
    }
    if (next === video) return;
    playbackEvents.forEach((event) => video?.removeEventListener(event, renderSubtitle));
    video?.removeEventListener('loadedmetadata', onTracksReady);
    video = next;
    view.bindVideo(video);
    playbackEvents.forEach((event) => video?.addEventListener(event, renderSubtitle));
    video?.addEventListener('loadedmetadata', onTracksReady);
    renderSubtitle();
    restorePreference();
  };

  bindVideo();
  void browser.storage.local.get(preferenceKey).then((stored) => {
    if (disposed || preferenceChanged) return;
    const choice = stored[preferenceKey] as Partial<typeof preference> | undefined;
    if (typeof choice?.id === 'string' && typeof choice.label === 'string') {
      preference = {
        id: choice.id,
        label: choice.label,
        language: typeof choice.language === 'string' ? choice.language : undefined,
      };
      listeners.forEach((listener) => listener());
      onTracksReady();
    }
  }).catch(() => subtitleLog('warn', 'Could not read language preference'));

  ctx.onInvalidated(() => {
    disposed = true;
    loadChoice({ id: '', label: '' }, false);
    playbackEvents.forEach((event) => video?.removeEventListener(event, renderSubtitle));
    video?.removeEventListener('loadedmetadata', onTracksReady);
    window.removeEventListener(subtitleResultEvent, onResult);
    window.removeEventListener(subtitleTracksReadyEvent, onTracksReady);
    view.dispose();
  });

  return {
    select,
    bindVideo,
    getSelection: () => selected || (load && !load.savePreference ? load.choice.id : ''),
    getActiveSelection: () => selected,
    getStatus: () => noticeText || (selected && !hasActiveCue ? browser.i18n.getMessage('noActiveCue') : ''),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
