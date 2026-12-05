import { lightTheme } from './presets/light';
import { terminalLightTheme, terminalDarkTheme } from './presets/monochrome';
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
