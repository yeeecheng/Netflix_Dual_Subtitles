import { maskPrimarySubtitle } from '../../core/primary-subtitle-mask';
import { getPlayerTracks, trackIdentity, type NetflixTrack } from './player';

const playerOperationTimeoutMs = 2500;
const resourceWaitMs = 3500;
const resourcePollMs = 125;
const primaryMenuSettleMs = 80;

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

export function createTrackPreparation() {
  let queue: Promise<unknown> = Promise.resolve();
  // Netflix offers no cancellation for this API. A timed-out operation could still
  // change the player later, so do not issue another temporary switch on that player.
  const uncertainPlayers = new WeakSet<object>();

  return function prepareTrack(
    episodeId: string,
    track: NetflixTrack,
    getResource: () => string | undefined,
    signal: AbortSignal,
    onLoading: () => void,
    log: (stage: string, status?: Record<string, unknown>) => void,
  ) {
    const isCurrentEpisode = () => location.pathname === `/watch/${episodeId}`;
    const operation = queue.then(async () => {
      if (signal.aborted || !isCurrentEpisode()) return;
      const available = getResource();
      if (available) return available;

      const playback = getPlayerTracks(episodeId);
      const player = playback?.player;
      const setTrack = player?.setTimedTextTrack;
      if (!player || !setTrack || uncertainPlayers.has(player)) return;

      const active = player.getTimedTextTrack?.();
      const previous = active === null ? playback?.offTrack : active;
      if (!previous) return;

      const switchTrack = async (choice: NetflixTrack) => {
        let timer: number | undefined;
        try {
          const completed = await Promise.race([
            Promise.resolve(setTrack.call(player, choice)).then(() => true),
            new Promise<false>((resolve) => {
              timer = window.setTimeout(() => {
                uncertainPlayers.add(player);
                resolve(false);
              }, playerOperationTimeoutMs);
            }),
          ]);
          if (!completed) log('Player operation timed out; temporary switching is disabled for this player');
          return completed;
        } finally {
          window.clearTimeout(timer);
        }
      };

      let userSelectedPrimary = false;
      const notePrimarySelection = (event: Event) => {
        if (event.target instanceof Element && event.target.closest('[data-uia^="subtitle-item-"]')) {
          userSelectedPrimary = true;
        }
      };
      const unmask = maskPrimarySubtitle();
      document.addEventListener('click', notePrimarySelection, true);
      try {
        try {
          onLoading();
          if (!await switchTrack(track)) return;
          const deadline = performance.now() + resourceWaitMs;
          while (!signal.aborted && !userSelectedPrimary && isCurrentEpisode() && performance.now() < deadline) {
            const resource = getResource();
            if (resource) return resource;
            await wait(resourcePollMs, signal);
          }
        } finally {
          if (!uncertainPlayers.has(player) && !userSelectedPrimary && isCurrentEpisode()) {
            const currentPlayback = getPlayerTracks(episodeId);
            const current = player.getTimedTextTrack?.();
            if (currentPlayback?.player === player && currentPlayback.session === playback?.session
              && current && trackIdentity(current) === trackIdentity(track)) {
              if (await switchTrack(previous)) await wait(primaryMenuSettleMs, signal);
            }
          }
        }
      } finally {
        document.removeEventListener('click', notePrimarySelection, true);
        unmask();
      }
    });
    queue = operation.catch(() => undefined);
    return operation;
  };
}
