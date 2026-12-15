import { listen } from '@tauri-apps/api/event';
import { useEffect, useEffectEvent } from 'react';
import { checkUpdates } from '../features/updates/updateState';
import { getLocale } from '../lib/i18n';
import { call, desktop, errorText } from '../lib/ipc';
import { requestSettings } from '../lib/settingsRequest';
import { appLinks } from './appLinks';

/** Sent to the main window by the macOS menu bar (`macos_menu.rs`), with the chosen item's id. */
const appMenuEvent = 'app-menu';

const openUrl = (url: string) => call('url_open', { url });

/**
 * Carries out a menu bar item: About and Check for Updates open the Settings categories Windows
 * users reach from the title bar, and the help items open the app's pages in the browser.
 */
export function runAppMenuItem(id: unknown, fail: (message: string) => void, open = openUrl) {
  const visit = (url: string) => void open(url).catch((e) => fail(errorText(e)));
  switch (id) {
    case 'about':
      return requestSettings({ section: 'about' });
    case 'checkUpdates':
      // Started first, so the category that opens next already reads the check as running.
      void checkUpdates(false).catch((e) => fail(errorText(e)));
      return requestSettings({ section: 'update' });
    case 'website':
      return visit(appLinks.website(getLocale()));
    case 'guide':
    case 'github':
    case 'issues':
    case 'sponsor':
      return visit(appLinks[id]);
  }
}

/** Run by the main window, which holds Settings. Other platforms have no menu bar to send it. */
export function useAppMenu(fail: (message: string) => void) {
  const report = useEffectEvent(fail);
  useEffect(() => {
    if (!desktop) return;
    const stop = listen<unknown>(appMenuEvent, (event) =>
      runAppMenuItem(event.payload, (message) => report(message)),
    );
    return () => void stop.then((unlisten) => unlisten());
  }, []);
}
