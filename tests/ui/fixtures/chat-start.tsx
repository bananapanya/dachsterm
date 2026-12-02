// Isolated UI fixture. This is not part of the production entry point.
// The start screen a session's "open as chat" shows (AC.6), with what it hands on.
import { createRoot } from 'react-dom/client';
import { ChatOpenDialog } from '../../../src/features/chat/ChatOpenDialog';
import { blankProfile } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';

declare global {
  interface Window {
    __chatStart: { folder: string; program: string; mode: string } | null;
  }
}
window.__chatStart = null;

applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(
  <ChatOpenDialog
    profile={{ ...blankProfile(), id: 'p1', name: 'web01', host: 'web01.example' }}
    program="claude"
    open={(folder, program, mode) => (window.__chatStart = { folder, program, mode })}
    close={() => {}}
  />,
);
