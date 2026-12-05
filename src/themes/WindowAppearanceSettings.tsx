import { useState, useSyncExternalStore } from 'react';
import { tr } from '../lib/i18n';
import { getAppearance, setAppearance, subscribeAppearance } from './appearance';
import './appearance.css';

export function WindowAppearanceSettings() {
  const { glass, transparency } = useSyncExternalStore(subscribeAppearance, getAppearance);
  const [saved, setSaved] = useState(true);
  return (
    <fieldset className="window-appearance">
      <legend>{tr('themes.appearance.windows')}</legend>
      <label className="window-glass-toggle">
        <input
          type="checkbox"
          checked={glass}
          onChange={(e) => setSaved(setAppearance('glass', e.target.checked))}
        />
        {tr('themes.appearance.glass')}
      </label>
      <label htmlFor="window-transparency">
        {tr('themes.appearance.transparency')}{' '}
        <output htmlFor="window-transparency">{transparency}%</output>
      </label>
      <input
        id="window-transparency"
        type="range"
        min="0"
        max="100"
        value={transparency}
        aria-valuetext={transparency + '%'}
        onChange={(e) => setSaved(setAppearance('transparency', e.target.valueAsNumber))}
      />
      {!saved && (
        <p role="alert" className="inline-error">
          {tr('themes.appearance.unsaved')}
        </p>
      )}
      {glass && (
        <p className="glass-fallback" role="status">
          {tr('themes.appearance.fallback')}
        </p>
      )}
    </fieldset>
  );
}
