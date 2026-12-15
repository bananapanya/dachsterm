import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useEffectEvent } from 'react';
import { desktop } from '../lib/ipc';
import { actionEntries, pressed } from './actionCatalog';
import type { Side } from './workspaceLayout';

/** App-wide shortcuts. Their keys are in `actionCatalog.ts`. */
export type AppShortcut =
  | { name: 'fullscreen' }
  | { name: 'moveFocus'; side: Side }
  | { name: 'zoom' }
  | { name: 'local' }
  | { name: 'newConnection' }
  | { name: 'newApi' }
  | { name: 'sidebar' }
  | { name: 'terminalSearch' }
  | { name: 'sessionSearch' }
  | { name: 'files' }
  | { name: 'inputScope' }
  | { name: 'splitRight' }
  | { name: 'server' }
  | { name: 'review' }
  | { name: 'commands' }
  | { name: 'tunnels' }
  | { name: 'help' }
  | { name: 'nextAgent' }
  | { name: 'chat' }
  | { name: 'palette' }
  | { name: 'settings' };

type Keys = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> &
  Partial<Pick<KeyboardEvent, 'getModifierState'>>;

/**
 * Command+W closes the focused tab, as in other Mac apps, and with no tab left the window. The menu
 * has no Close Window (`macos_menu.rs`): it closed the window, and so quit, on the first press.
 * Ctrl+W stays with the shell, where it deletes a word.
 */
export const closesTab = (e: Keys) =>
  e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyW';

/** Closes this window through its usual checks (`useWindowClose`). */
export function closeWindow() {
  // A refused close is the user's answer to those checks, and nothing else can go wrong here.
  if (desktop)
    void getCurrentWindow()
      .close()
      .catch(() => {});
}

/** The shortcut a key press means, by physical key so a keyboard layout does not change it. */
export function appShortcut(e: Keys): AppShortcut | null {
  for (const entry of actionEntries)
    if (entry.keys && entry.shortcut && pressed(entry.keys, e)) return entry.shortcut;
  return null;
}

/**
 * Runs app shortcuts before the terminal sees the key. A dialog keeps its keys, and a key that is
 * not a shortcut goes on to the terminal untouched.
 */
export function useAppShortcuts(
  /** A shortcut the focused content uses itself right now. */
  keptByContent: (shortcut: AppShortcut) => boolean,
  run: (shortcut: AppShortcut) => void,
  /** False when there was no tab to close. */
  closeTab: () => boolean,
) {
  const handle = useEffectEvent((e: KeyboardEvent) => {
    const close = closesTab(e);
    // Even under a dialog, or the menu would still quit the app.
    if (close) e.preventDefault();
    if (document.querySelector('dialog[open]')) return;
    if (close) {
      e.stopPropagation();
      if (!closeTab()) closeWindow();
      return;
    }
    const shortcut = appShortcut(e);
    if (!shortcut || keptByContent(shortcut)) return;
    e.preventDefault();
    e.stopPropagation();
    run(shortcut);
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => handle(e);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, []);
}
