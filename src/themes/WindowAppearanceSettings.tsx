import { useState, useSyncExternalStore } from 'react';
import { SettingGroup, SettingRow } from '../components/SettingRows';
import { tr } from '../lib/i18n';
import { getAppearance, setAppearance, subscribeAppearance } from './appearance';
import './appearance.css';

export function WindowAppearanceSettings() {
  const { glass, transparency } = useSyncExternalStore(subscribeAppearance, getAppearance);
  const [saved, setSaved] = useState(true);
  return (
    <>
      <SettingGroup title={tr('themes.appearance.windows')}>
        <SettingRow label={tr('themes.appearance.glass')}>
          <input
            type="checkbox"
            className="switch"
            checked={glass}
            onChange={(e) => setSaved(setAppearance('glass', e.target.checked))}
          />
        </SettingRow>
        <SettingRow
          label={
            <>
              {tr('themes.appearance.transparency')}{' '}
              <span className="setting-value">{transparency}%</span>
            </>
          }
        >
          <input
            className="window-transparency"
            type="range"
            min="0"
            max="100"
            value={transparency}
            aria-valuetext={transparency + '%'}
            onChange={(e) => setSaved(setAppearance('transparency', e.target.valueAsNumber))}
          />
        </SettingRow>
      </SettingGroup>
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
    </>
  );
}
