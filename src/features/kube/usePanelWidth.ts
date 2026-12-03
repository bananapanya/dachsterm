import { useState } from 'react';
import { saveSetting } from '../../lib/saveSetting';

const WIDTH_KEY = 'dachsterm.kube.panelWidth';
export const PANEL_MIN_WIDTH = 280;
export const PANEL_MAX_WIDTH = 1400;
export const PANEL_DEFAULT_WIDTH = 520;
const DEFAULT_WIDTH = PANEL_DEFAULT_WIDTH;
/** The saved width, leaving the tree its minimum and the handle its own width. */
export const panelWidthStyle = (width: number) => `min(${width}px, calc(100% - 206px))`;

function readWidth() {
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    return saved >= PANEL_MIN_WIDTH && saved <= PANEL_MAX_WIDTH ? saved : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

/** The side panel keeps one width, whichever screen it is opened from. */
export function usePanelWidth() {
  const [width, setWidth] = useState(readWidth);
  const change = (next: number) => {
    setWidth(next);
    saveSetting(WIDTH_KEY, String(next));
  };
  return { width, change };
}
