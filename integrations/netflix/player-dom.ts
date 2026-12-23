export function findPlaybackVideo() {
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
  return next;
}
