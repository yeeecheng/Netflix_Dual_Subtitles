import { subtitleDebugEnabled, subtitleLog } from '../../core/subtitle-debug';
import { useSyncExternalStore, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import type { startSecondarySubtitles } from '../../features/subtitles/controller';

interface SubtitleOption {
  id: string;
  label: string;
  rowStyle: CSSProperties;
  checkStyle: CSSProperties;
  separatorStyle?: CSSProperties;
}

type SubtitleController = ReturnType<typeof startSecondarySubtitles>;

function SecondarySubtitleOptions({ options, headingStyle, viewportStyle, contentHeight, subtitles }: {
  options: SubtitleOption[];
  headingStyle: CSSProperties;
  viewportStyle: CSSProperties;
  contentHeight: number;
  subtitles: SubtitleController;
}) {
  const preferred = useSyncExternalStore(subtitles.subscribe, subtitles.getSelection);
  const selected = options.some(({ id }) => id === preferred) ? preferred : '';
  const active = useSyncExternalStore(subtitles.subscribe, subtitles.getActiveSelection);
  const status = useSyncExternalStore(subtitles.subscribe, subtitles.getStatus);

  return (
    <section aria-label={browser.i18n.getMessage('secondarySubtitles')}>
      <h3 style={headingStyle}>{browser.i18n.getMessage('secondarySubtitles')}</h3>
      {status && <span role="status" style={{
        position: 'absolute', insetInlineEnd: '0.5em', top: headingStyle.top,
        maxWidth: '45%', fontSize: '0.72em', textAlign: 'end',
      }}>{status}</span>}
      <div
        data-dual-subtitle-viewport
        style={{ overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'none', ...viewportStyle }}
        onWheel={(event) => event.stopPropagation()}
      >
        <ul style={{ position: 'relative', height: contentHeight, listStyle: 'none', padding: 0, margin: 0 }}>
          {options.map(({ id, label, rowStyle, checkStyle, separatorStyle }) => (
            <li key={id}>
              {separatorStyle && <div aria-hidden="true" style={separatorStyle} />}
              <button
                type="button"
                data-dual-subtitle-option={label}
                data-dual-subtitle-option-id={id}
                aria-pressed={selected === id}
                title={id && selected === id && active !== id ? browser.i18n.getMessage('preferencePending') : undefined}
                onClick={() => subtitles.select(id, label)}
                style={{
                  background: 'transparent',
                  border: 0,
                  color: selected === id ? 'inherit' : 'rgba(255, 255, 255, 0.68)',
                  cursor: 'pointer',
                  padding: 0,
                  boxSizing: 'border-box',
                  insetInlineEnd: 0,
                  textAlign: 'start',
                  whiteSpace: 'nowrap',
                  ...rowStyle,
                }}
              >
                {selected === id && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 20 14"
                    preserveAspectRatio="none"
                    style={{
                      position: 'absolute',
                      insetInlineStart: 'auto',
                      insetInlineEnd: '100%',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      ...checkStyle,
                    }}
                  >
                    <path d="M1 7l6 6L19 1" fill="none" stroke="currentColor" strokeWidth="1.6" />
                  </svg>
                )}
                {id ? label : browser.i18n.getMessage('off')}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function attachSubtitleMenu(menu: HTMLElement, subtitles: SubtitleController) {
  const list = menu.querySelector('li[data-uia^="subtitle-item-"]')?.closest('ul');
  const sourceColumn = list?.parentElement;
  const heading = sourceColumn?.querySelector('h3');
  if (!list || !sourceColumn || !heading) return;

  const originalTitle = heading.textContent;
  const primaryTitle = browser.i18n.getMessage('primarySubtitles');
  heading.textContent = primaryTitle;

  const column = document.createElement('div');
  column.setAttribute('data-dual-subtitle-menu', '');

  const tracePointer = (event: PointerEvent) => {
    if (!subtitleDebugEnabled()) return;
    const viewport = column.querySelector('[data-dual-subtitle-viewport]');
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom) return;
    const target = event.target instanceof Element ? event.target : null;
    subtitleLog('info', 'Pointer pressed in secondary subtitle column', {
      option: target?.closest('[data-dual-subtitle-option]')?.getAttribute('data-dual-subtitle-option'),
      target: target?.tagName,
      insideColumn: Boolean(target && column.contains(target)),
    });
  };
  document.addEventListener('pointerdown', tracePointer, true);
  column.style.cssText = 'position: relative; box-sizing: border-box; color: white; flex: 1 0 auto;';
  menu.append(column);

  const root = createRoot(column);
  const getScrollHost = () => {
    for (let element: HTMLElement | null = list; element; element = element.parentElement) {
      if (/^(auto|scroll)$/.test(getComputedStyle(element).overflowY)) return element;
      if (element === sourceColumn) break;
    }
    return list;
  };

  const updateLayout = () => {
    const sourceBounds = sourceColumn.getBoundingClientRect();
    const columnBounds = column.getBoundingClientRect();
    const scaleX = sourceBounds.width / sourceColumn.offsetWidth || 1;
    const scaleY = sourceBounds.height / sourceColumn.offsetHeight || 1;
    const align = (element: Element): CSSProperties => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        position: 'absolute',
        top: (bounds.top - columnBounds.top) / scaleY,
        left: (bounds.left - sourceBounds.left) / scaleX,
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        margin: 0,
      };
    };

    column.style.flexBasis = `${sourceColumn.offsetWidth}px`;
    const listBounds = list.getBoundingClientRect();
    const scrollHost = getScrollHost();
    const scrollBounds = scrollHost.getBoundingClientRect();
    const topOfList = scrollHost === sourceColumn
      ? Math.max(heading.getBoundingClientRect().bottom, scrollBounds.top)
      : scrollBounds.top;
    const viewportHeight = Math.max(0, (scrollBounds.bottom - topOfList) / scaleY);
    const alignRow = (element: Element): CSSProperties => ({
      ...align(element),
      top: (element.getBoundingClientRect().top - listBounds.top) / scaleY + list.scrollTop,
    });

    const rows = Array.from(list.querySelectorAll<HTMLElement>('li[data-uia^="subtitle-item-"]'));
    const nativeCheck = list.querySelector<SVGElement>('svg[data-icon="CheckmarkMedium"]');
    const nativeCheckBounds = nativeCheck?.querySelector('path')?.getBoundingClientRect();
    const nativeCheckLabel = nativeCheck?.nextElementSibling?.getBoundingClientRect();
    const checkStyle: CSSProperties = nativeCheckBounds ? {
      width: nativeCheckBounds.width / scaleX,
      height: nativeCheckBounds.height / scaleY,
      marginInlineEnd: nativeCheckLabel
        ? Math.max(0, (nativeCheckLabel.left - nativeCheckBounds.right) / scaleX)
        : 0,
    } : { width: '1em', height: '1em' };

    const options = rows.map((row, index) => {
      const label = row.querySelector('div > div') ?? row;
      const separator = row.previousElementSibling;
      return {
        id: index === 0 ? '' : (row.dataset.uia ?? '').replace(/^subtitle-item-(selected-)?/, ''),
        label: label.textContent?.trim() ?? '',
        rowStyle: {
          ...alignRow(label),
          top: (row.getBoundingClientRect().top - listBounds.top) / scaleY + list.scrollTop,
          minHeight: row.offsetHeight,
        },
        checkStyle,
        separatorStyle: separator instanceof HTMLElement && separator.tagName === 'DIV'
          ? {
              ...alignRow(separator),
              width: separator.offsetWidth,
              height: separator.offsetHeight,
              background: 'rgba(255, 255, 255, 0.28)',
            }
          : undefined,
      };
    });

    const nativeHeadingStyle = getComputedStyle(heading);
    root.render(
      <SecondarySubtitleOptions
        options={options}
        subtitles={subtitles}
        headingStyle={{ ...align(heading), padding: nativeHeadingStyle.padding }}
        viewportStyle={{
          position: 'absolute',
          insetInline: 0,
          top: (topOfList - columnBounds.top) / scaleY,
          height: viewportHeight,
        }}
        contentHeight={list.scrollHeight}
      />,
    );
  };

  const resizeObserver = new ResizeObserver(updateLayout);
  resizeObserver.observe(sourceColumn);
  resizeObserver.observe(list);
  const listObserver = new MutationObserver(updateLayout);
  listObserver.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-uia'] });
  window.addEventListener('resize', updateLayout);
  updateLayout();

  return () => {
    document.removeEventListener('pointerdown', tracePointer, true);
    resizeObserver.disconnect();
    listObserver.disconnect();
    window.removeEventListener('resize', updateLayout);
    root.unmount();
    column.remove();
    if (heading.textContent === primaryTitle) heading.textContent = originalTitle;
  };
}
