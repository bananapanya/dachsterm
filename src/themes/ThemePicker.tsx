import { richText, tr } from '../lib/i18n';
import { useState, type CSSProperties } from 'react';
import { themes } from './registry';
import { useTheme } from './useTheme';
import { selectTheme } from './store';
import { cssVariables } from './adapters/css';
import './picker.css';
import { WindowAppearanceSettings } from './WindowAppearanceSettings';

const categoryLabels = {
  Studio: 'themes.category.studio',
  기본: 'themes.category.default',
  화이트: 'themes.category.white',
  다크: 'themes.category.dark',
  레트로: 'themes.category.retro',
  터미널: 'themes.category.terminal',
} as const;
export function ThemePicker() {
  const selected = useTheme();
  const [saved, setSaved] = useState(true);
  return (
    <section className="theme-settings" aria-label={tr('themes.themePicker.themeSettings')}>
      <WindowAppearanceSettings />
      <fieldset className="theme-picker">
        <legend>{tr('themes.themePicker.themeSelection')}</legend>
        <div className="theme-grid">
          {themes.map((theme) => (
            <label className="theme-card" key={theme.id} data-selected={selected.id === theme.id}>
              <div
                className="theme-thumbnail"
                aria-hidden="true"
                style={{ ...cssVariables(theme), colorScheme: theme.colorScheme } as CSSProperties}
              >
                <div className="theme-mini-toolbar">
                  <i />
                  <i />
                  <i />
                  <span>DachsTerm</span>
                </div>
                <div className="theme-mini-workspace">
                  <div className="theme-mini-sidebar">
                    <i />
                    <i />
                    <i />
                  </div>
                  <div className="theme-mini-terminal">
                    <span>
                      <b>~</b> ssh workspace
                    </span>
                    <span className="theme-mini-prompt">
                      ❯ <i />
                    </span>
                    <div className="theme-mini-ansi">
                      {['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'].map((color) => (
                        <i key={color} style={{ background: `var(--terminal-${color})` }} />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              <div className="theme-card-label">
                <input
                  type="radio"
                  name="theme"
                  value={theme.id}
                  checked={selected.id === theme.id}
                  onChange={() => setSaved(selectTheme(theme.id))}
                  aria-label={theme.name}
                />
                <strong>{theme.name}</strong>
                <span>{tr(categoryLabels[theme.category])}</span>
              </div>
              <p>{theme.description}</p>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="theme-current" role="status">
        {richText('themes.themePicker.currentTheme', {
          value1: <strong>{selected.name}</strong>,
          value2: saved
            ? tr('themes.themePicker.autoSave')
            : tr('themes.themePicker.applyOnlyToThisWindow'),
        })}
      </p>
      {!saved && (
        <p role="alert" className="inline-error">
          {tr('themes.themePicker.failedToSaveThemeThe')}
        </p>
      )}
    </section>
  );
}
