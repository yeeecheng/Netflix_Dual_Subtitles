import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  readSubtitleStyle,
  subtitleStyleControls,
  subtitleStyleKey,
  type SubtitleStyle,
} from '../../features/settings/subtitle-style';
import './style.css';

function DefaultMark({ setting }: { setting: keyof SubtitleStyle }) {
  const { min, max, initial } = subtitleStyleControls[setting];
  const position = (initial - min) / (max - min) * 100;
  return (
    <span className="scale" aria-hidden="true">
      <span className="default-mark" style={{ left: `${position}%` }}>{browser.i18n.getMessage('defaultValue')}</span>
    </span>
  );
}

function SubtitleSettings() {
  const [style, setStyle] = useState<SubtitleStyle>();
  const [error, setError] = useState('');
  const latest = useRef<SubtitleStyle | undefined>(undefined);
  const saveVersion = useRef(0);

  useEffect(() => {
    let active = true;
    void browser.storage.local.get(subtitleStyleKey).then((stored) => {
      if (!active) return;
      latest.current = readSubtitleStyle(stored[subtitleStyleKey]);
      setStyle(latest.current);
    }).catch(() => {
      if (active) setError(browser.i18n.getMessage('settingsReadError'));
    });
    return () => { active = false; };
  }, []);

  function updateStyle(key: keyof SubtitleStyle, value: number) {
    if (!latest.current) return;
    const next = readSubtitleStyle({ ...latest.current, [key]: value });
    latest.current = next;
    setStyle(next);
    setError('');
    const version = ++saveVersion.current;
    void browser.storage.local.set({ [subtitleStyleKey]: next }).catch(() => {
      if (saveVersion.current === version) setError(browser.i18n.getMessage('settingsSaveError'));
    });
  }

  return (
    <main>
      <h1>{document.title}</h1>
      {([
        ['fontScale', 'fontSize', 'small', 'large'],
        ['verticalPosition', 'verticalPosition', 'top', 'bottom'],
        ['backgroundTransparency', 'backgroundTransparency', 'opaque', 'transparent'],
      ] as const).map(([key, label, start, end]) => {
        const { min, max, step, initial } = subtitleStyleControls[key];
        return (
          <label className="control" key={key}>
            <span>{browser.i18n.getMessage(label)} <output>{style ? `${style[key]}%` : '—'}</output></span>
            <span className="slider-row">
              <span className="endpoint start">{browser.i18n.getMessage(start)}</span>
              <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={style?.[key] ?? initial}
                onChange={(event) => updateStyle(key, event.currentTarget.valueAsNumber)}
                disabled={!style}
              />
              <span className="endpoint end">{browser.i18n.getMessage(end)}</span>
              <DefaultMark setting={key} />
            </span>
          </label>
        );
      })}
      {error && <p role="status">{error}</p>}
    </main>
  );
}

document.documentElement.lang = browser.i18n.getUILanguage();
document.title = browser.i18n.getMessage('settingsTitle');

createRoot(document.getElementById('app')!).render(<SubtitleSettings />);
