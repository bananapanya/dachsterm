import { initializeNativeLanguage } from './lib/ipc';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { DetachedChatWindow } from './app/DetachedChatWindow';
import { DetachedWindow } from './app/DetachedWindow';
import { App } from './app/App';
import './app/styles.css';
import './app/workspace.css';
import { applyTheme } from './themes/adapters/css';
import { getCurrentTheme } from './themes/store';
import { installUiScale } from './themes/uiScale';
import { installWindowAppearance } from './themes/windowAppearance';
// Apply persisted tokens before the first React paint, including detached windows.
initializeNativeLanguage();
applyTheme(getCurrentTheme());
const stopAppearance = installWindowAppearance();
const stopScale = installUiScale();
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    stopAppearance();
    stopScale();
  });
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {new URLSearchParams(location.search).get('detached') ? (
      <DetachedWindow id={new URLSearchParams(location.search).get('detached')!} />
    ) : new URLSearchParams(location.search).get('chat') ? (
      <DetachedChatWindow id={new URLSearchParams(location.search).get('chat')!} />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
