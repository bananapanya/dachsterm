import { richText, tr } from '../lib/i18n';
import { useState, type CSSProperties } from 'react';
import { SettingGroup, SettingRow } from '../components/SettingRows';
import type { ThemeDefinition } from './contract';
import { themes } from './registry';
import { useThemeChoice } from './useTheme';
import { selectTheme, setFollowSystem } from './store';
import { cssVariables } from './adapters/css';
import './picker.css';
import { WindowAppearanceSettings } from './WindowAppearanceSettings';

const categoryLabels = {
  Studio: 'themes.category.studio',
  기본: 'themes.category.default',
  화이트: 'themes.category.white',
  다크: 'themes.category.dark',
  레트로: 'themes.category.retro',
  픽셀: 'themes.category.pixel',
  터미널: 'themes.category.terminal',
} as const;
// Light first: it is the appearance the default theme has.
const schemes = [
  ['light', 'themes.themePicker.lightThemes', 'themes.themePicker.whenLight'],
  ['dark', 'themes.themePicker.darkThemes', 'themes.themePicker.whenDark'],
] as const;

/** A small drawing of the app in the theme's own colors, type and corners. */
function Thumbnail({ theme }: { theme: ThemeDefinition }) {
  return (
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
  );
}

export function ThemePicker() {
  const choice = useThemeChoice();
  const [saved, setSaved] = useState(true);
  const { followSystem, current } = choice;
  return (
    <section className="theme-settings" aria-label={tr('themes.themePicker.themeSettings')}>
      <WindowAppearanceSettings />
      <SettingGroup
        title={tr('themes.themePicker.themeSelection')}
        foot={followSystem ? tr('themes.themePicker.followSystemHelp') : undefined}
      >
        <SettingRow label={tr('themes.themePicker.followSystem')}>
          <input
            type="checkbox"
            className="switch"
            checked={followSystem}
            onChange={(e) => setSaved(setFollowSystem(e.target.checked))}
          />
        </SettingRow>
      </SettingGroup>
      {schemes.map(([scheme, title, slotLabel]) => {
        // While following the system each appearance has its own pick, so each list is a group
        // of its own. Otherwise one theme is picked among all of them.
        const picked = followSystem ? choice[scheme] : current;
        return (
          <fieldset className="theme-picker" key={scheme}>
            <legend>{tr(title)}</legend>
            <div className="theme-grid">
              {themes
                .filter((theme) => theme.colorScheme === scheme)
                .map((theme) => (
                  <label
                    className="theme-card"
                    key={theme.id}
                    data-selected={picked.id === theme.id}
                  >
                    <Thumbnail theme={theme} />
                    <div className="theme-card-label">
                      <input
                        type="radio"
                        name={followSystem ? `theme-${scheme}` : 'theme'}
                        value={theme.id}
                        checked={picked.id === theme.id}
                        onChange={() => setSaved(selectTheme(theme.id))}
                        aria-label={theme.name}
                      />
                      <strong>{theme.name}</strong>
                      {followSystem && picked.id === theme.id ? (
                        <span className="theme-card-slot">{tr(slotLabel)}</span>
                      ) : (
                        <span>{tr(categoryLabels[theme.category])}</span>
                      )}
                    </div>
                    <p>{theme.description}</p>
                  </label>
                ))}
            </div>
          </fieldset>
        );
      })}
      <p className="theme-current" role="status">
        {followSystem
          ? richText('themes.themePicker.followingThemes', {
              light: <strong>{choice.light.name}</strong>,
              dark: <strong>{choice.dark.name}</strong>,
              current: <strong>{current.name}</strong>,
              saved: saved
                ? tr('themes.themePicker.autoSave')
                : tr('themes.themePicker.applyOnlyToThisWindow'),
            })
          : richText('themes.themePicker.currentTheme', {
              value1: <strong>{current.name}</strong>,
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
