export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export function parseTtml(xml: string): SubtitleCue[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (root.localName !== 'tt') return [];

  const tickRate = Number(root.getAttributeNS('http://www.w3.org/ns/ttml#parameter', 'tickRate'));

  const rubyAnnotations = new Set(
    Array.from(doc.getElementsByTagNameNS('*', 'style'))
      .filter((style) => style.getAttributeNS('http://www.w3.org/ns/ttml#styling', 'ruby') === 'text')
      .map((style) => style.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'id')),
  );

  const seconds = (value: string | null) => {
    if (!value) return NaN;
    const clock = /^(\d{2,}):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(value);
    if (clock) return Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
    const offset = /^(\d+(?:\.\d+)?)(ms|s|t)$/.exec(value);
    if (!offset) return NaN;
    const amount = Number(offset[1]);
    if (offset[2] === 'ms') return amount / 1000;
    if (offset[2] === 's') return amount;
    return tickRate > 0 ? amount / tickRate : NaN;
  };

  return Array.from(doc.getElementsByTagNameNS('*', 'p')).flatMap((paragraph) => {
    const start = seconds(paragraph.getAttribute('begin'));
    const end = seconds(paragraph.getAttribute('end'));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];

    for (const span of paragraph.getElementsByTagNameNS('*', 'span')) {
      if (rubyAnnotations.has(span.getAttribute('style'))) span.textContent = '';
    }
    for (const lineBreak of Array.from(paragraph.getElementsByTagNameNS('*', 'br'))) {
      lineBreak.replaceWith('\n');
    }
    const text = paragraph.textContent?.trim();
    return text ? [{ start, end, text }] : [];
  });
}
