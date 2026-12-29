// Isolated UI fixture. This is not part of the production entry point.
// The title bar's chat popover with chats of an earlier run of the app (AC.9).
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatLauncher } from '../../../src/app/ChatLauncher';
import type { PastChat } from '../../../src/app/PastChats';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';

declare global {
  interface Window {
    /** What the rows were asked to do, in order. */
    __pastChats: string[];
  }
}
window.__pastChats = [];
const did = (what: string) => () => window.__pastChats.push(what);

function Fixture() {
  const [open, setOpen] = useState(true);
  const [past, setPast] = useState<PastChat[]>(
    [
      { id: 'a', title: 'web01', detail: '/srv/app', program: 'claude' as const, running: true },
      {
        id: 'b',
        title: '이 PC',
        detail: '/Users/me/work',
        program: 'codex' as const,
        running: false,
      },
    ].map((row) => ({
      ...row,
      go: did(`go ${row.id}`),
      forget: () => {
        did(`forget ${row.id}`)();
        setPast((rows) => rows.filter((r) => r.id !== row.id));
      },
    })),
  );
  return (
    <ChatLauncher
      open={open}
      setOpen={setOpen}
      target={{ reason: '따라갈 터미널 탭이 없습니다.' }}
      launch={{ mode: 'follow', fixed: null, recent: [], program: 'claude' }}
      setLaunch={() => {}}
      choices={[]}
      choose={() => {}}
      favorites={[]}
      describe={() => null}
      openNew={() => {}}
      openAt={() => {}}
      chats={[]}
      select={() => {}}
      past={past}
    />
  );
}

applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(<Fixture />);
