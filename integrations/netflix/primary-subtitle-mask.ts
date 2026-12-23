const snapshotAttribute = 'data-dual-subtitle-snapshot';

const nativeCaptions = '.player-timedtext';
const primaryColumn = '[data-uia="selector-audio-subtitle"] > div:has(> ul > [data-uia^="subtitle-item-"])';

export function maskPrimarySubtitle() {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    ${nativeCaptions}:not([${snapshotAttribute}]), ${primaryColumn} {
      opacity: 0 !important;
      pointer-events: none !important;
    }
  `);

  const snapshots: HTMLElement[] = [];
  for (const element of document.querySelectorAll<HTMLElement>(`${nativeCaptions}, ${primaryColumn}`)) {
    if (!element.parentElement || !element.getClientRects().length) continue;

    const bounds = element.getBoundingClientRect();
    const snapshot = element.cloneNode(true) as HTMLElement;
    snapshot.setAttribute(snapshotAttribute, '');
    snapshot.setAttribute('aria-hidden', 'true');
    snapshot.inert = true;
    for (const node of [snapshot, ...snapshot.querySelectorAll('[id], [data-uia]')]) {
      node.removeAttribute('id');
      node.removeAttribute('data-uia');
    }

    Object.assign(snapshot.style, {
      position: 'absolute',
      inset: 'auto',
      margin: '0',
      boxSizing: 'border-box',
      width: `${element.offsetWidth}px`,
      height: `${element.offsetHeight}px`,
      pointerEvents: 'none',
    });
    element.after(snapshot);
    const parent = snapshot.offsetParent;
    const origin = parent?.getBoundingClientRect();
    const scaleX = parent instanceof HTMLElement && origin ? origin.width / parent.offsetWidth || 1 : 1;
    const scaleY = parent instanceof HTMLElement && origin ? origin.height / parent.offsetHeight || 1 : 1;
    snapshot.style.left = `${origin && parent
      ? (bounds.left - origin.left) / scaleX - parent.clientLeft + parent.scrollLeft
      : bounds.left + window.scrollX}px`;
    snapshot.style.top = `${origin && parent
      ? (bounds.top - origin.top) / scaleY - parent.clientTop + parent.scrollTop
      : bounds.top + window.scrollY}px`;
    snapshots.push(snapshot);
  }

  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((candidate) => candidate !== sheet);
    snapshots.forEach((snapshot) => snapshot.remove());
  };
}
