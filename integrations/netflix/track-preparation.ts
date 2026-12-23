import { maskPrimarySubtitle } from './primary-subtitle-mask';
import { getPlayerTracks, trackIdentity, type NetflixTrack } from './player';

const playerOperationTimeoutMs = 2500;
const resourceWaitMs = 3500;
const resourcePollMs = 125;
const primaryMenuSettleMs = 80;

type LogStage = (stage: string, status?: Record<string, unknown>) => void;
type TrackPreparation =
  | { status: 'ready'; url: string }
  | { status: 'pending' }
  | { status: 'unavailable' };

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = window.setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function settlesWithin(operation: Promise<unknown>) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      operation.then(() => true),
      new Promise<false>((resolve) => {
        timer = window.setTimeout(() => resolve(false), playerOperationTimeoutMs);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export function createTrackPreparation() {
  let queue: Promise<unknown> = Promise.resolve();
  const sessionsSettling = new Set<string>();
  let primarySelectionRevision = 0;
  const notePrimarySelection = (event: Event) => {
    if (!event.isTrusted || (event instanceof KeyboardEvent && ![' ', 'Enter'].includes(event.key))) return;
    if (event.target instanceof Element && event.target.closest('[data-uia^="subtitle-item-"]')) {
      primarySelectionRevision++;
    }
  };
  document.addEventListener('click', notePrimarySelection, true);
  document.addEventListener('keydown', notePrimarySelection, true);
  function waitForLateOperation(session: string, operation: Promise<unknown>, log: LogStage) {
    // Keep this session serialized until Netflix's original operation actually finishes.
    sessionsSettling.add(session);
    void operation.catch(() => {
      log('Late player operation failed');
    }).finally(() => {
      sessionsSettling.delete(session);
    });
  }

  return function prepareTrack(
    episodeId: string,
    track: NetflixTrack,
    getResource: () => string | undefined,
    signal: AbortSignal,
    onLoading: () => void,
    log: LogStage,
  ) {
    const isCurrentEpisode = () => location.pathname === `/watch/${episodeId}`;
    const operation = queue.then(async (): Promise<TrackPreparation> => {
      if (signal.aborted || !isCurrentEpisode()) return { status: 'unavailable' };
      const available = getResource();
      if (available) return { status: 'ready', url: available };

      const playback = getPlayerTracks(episodeId);
      if (!playback?.player.setTimedTextTrack) return { status: 'unavailable' };
      const { player, session } = playback;
      if (sessionsSettling.has(session)) return { status: 'pending' };

      const active = player.getTimedTextTrack?.();
      const previous = active === null ? playback.offTrack : active;
      if (!previous) return { status: 'unavailable' };

      const initialRevision = primarySelectionRevision;
      const ownsPrimarySelection = () => isCurrentEpisode() && initialRevision === primarySelectionRevision;
      const restorePrimary = async () => {
        if (!ownsPrimarySelection()) return;
        const latest = getPlayerTracks(episodeId);
        if (latest?.session !== session) return;

        // Netflix can return different player wrappers for the same active session.
        const current = latest.player.getTimedTextTrack?.();
        if (current && trackIdentity(current) === trackIdentity(track)) {
          await latest.player.setTimedTextTrack?.(previous);
        }
      };

      const unmask = maskPrimarySubtitle();
      let restoringAfterTimeout = false;
      try {
        try {
          onLoading();
          const switching = Promise.resolve(player.setTimedTextTrack?.(track));
          if (!await settlesWithin(switching)) {
            restoringAfterTimeout = true;
            log('Temporary subtitle switch is still pending');
            // Restore only after the original mutation settles, even if its request was canceled.
            waitForLateOperation(session, switching.then(restorePrimary, restorePrimary), log);
            return { status: 'pending' };
          }

          const deadline = performance.now() + resourceWaitMs;
          while (!signal.aborted && ownsPrimarySelection() && performance.now() < deadline) {
            const url = getResource();
            if (url) return { status: 'ready', url };
            await wait(resourcePollMs, signal);
          }
          return { status: 'unavailable' };
        } finally {
          if (!restoringAfterTimeout) {
            const restoring = restorePrimary();
            if (await settlesWithin(restoring)) {
              if (ownsPrimarySelection()) await wait(primaryMenuSettleMs, signal);
            } else {
              log('Restoring the primary subtitle is still pending');
              waitForLateOperation(session, restoring, log);
            }
          }
        }
      } finally {
        unmask();
      }
    });
    queue = operation.catch(() => undefined);
    return operation;
  };
}
