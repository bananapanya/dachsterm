import { lightTheme } from './presets/light';
import { terminalLightTheme, terminalDarkTheme } from './presets/monochrome';
import { pixelLightTheme, pixelDarkTheme, pixelPocketTheme } from './presets/pixel';
import { studioThemes } from './presets/studio';
import type { ThemeDefinition } from './contract';
import {
  whiteTheme,
  darkTheme,
  draculaTheme,
  nordTheme,
  catppuccinTheme,
  solarizedLightTheme,
  solarizedDarkTheme,
  greenTheme,
  amberTheme,
} from './presets/collection';
import {
  gruvboxLightTheme,
  gruvboxDarkTheme,
  retroLightTheme,
  retroDarkTheme,
  retroBlueLightTheme,
  retroBlueDarkTheme,
} from './presets/retro';
export const themes: readonly ThemeDefinition[] = [
  lightTheme,
  whiteTheme,
  darkTheme,
  draculaTheme,
  nordTheme,
  catppuccinTheme,
  gruvboxLightTheme,
  gruvboxDarkTheme,
  retroLightTheme,
  retroDarkTheme,
  retroBlueLightTheme,
  retroBlueDarkTheme,
  pixelLightTheme,
  pixelDarkTheme,
  pixelPocketTheme,
  solarizedLightTheme,
  solarizedDarkTheme,
  terminalLightTheme,
  terminalDarkTheme,
  greenTheme,
  amberTheme,
  ...studioThemes,
];
export const defaultTheme = lightTheme;
export function getTheme(id?: string | null): ThemeDefinition {
  return themes.find((theme) => theme.id === id) ?? defaultTheme;
}

/**
 * The theme to pair with `near` for the other system appearance: its light or dark sibling, then
 * another theme of its category, otherwise the standard theme of that appearance.
 */
export function themeFor(
  scheme: ThemeDefinition['colorScheme'],
  near: ThemeDefinition,
): ThemeDefinition {
  if (near.colorScheme === scheme) return near;
  const candidates = themes.filter((theme) => theme.colorScheme === scheme);
  const sibling = near.id.replace(/-(?:light|dark)$/, '-' + scheme);
  return (
    candidates.find((theme) => theme.id === sibling) ??
    candidates.find((theme) => theme.category === near.category) ??
    (scheme === 'dark' ? darkTheme : defaultTheme)
  );
}
