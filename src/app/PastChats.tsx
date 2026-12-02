import { tr } from '../lib/i18n';
import { useState } from 'react';
import { anchorBelow, ContextMenu, isMenuKey, type MenuPoint } from '../components/ContextMenu';
import type { ChatProgram } from '../features/chat/chatPlaces';

/** A chat of an earlier run of the app, as the launcher lists it (AC.9). */
export type PastChat = {
  id: string;
  title: string;
  detail: string;
  program: ChatProgram;
  /** Its runner may still be on the server, so opening reads the chat again from the start. */
  running: boolean;
  /** Opens it in a tab: read again, or continued in a new agent. */
  go(): void;
  /** Takes it off the list. A runner left on the server is stopped with the next chat there. */
  forget(): void;
};

/**
 * The launcher's past chats: one click opens one again, the context menu takes it off the list.
 * Chats open in a tab are not listed here.
 */
export function PastChats({ rows, done }: { rows: PastChat[]; done(run: () => void): () => void }) {
  const [menu, setMenu] = useState<{ at: MenuPoint; row: PastChat } | null>(null);
  if (!rows.length) return null;
  return (
    <>
      <h3>{tr('app.pastChats.pastChats')}</h3>
      <ul aria-label={tr('app.pastChats.pastChats')}>
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="chat-launch-row"
              title={
                row.running ? tr('app.pastChats.readAgainHint') : tr('app.pastChats.continueHint')
              }
              onClick={done(row.go)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ at: { x: e.clientX, y: e.clientY }, row });
              }}
              onKeyDown={(e) => {
                if (!isMenuKey(e)) return;
                e.preventDefault();
                setMenu({ at: anchorBelow(e.currentTarget), row });
              }}
            >
              <strong>{row.title}</strong>
              <span className="chat-launch-detail">{row.detail}</span>
              <small className="chat-launch-program">{row.program}</small>
              {row.running && (
                <small className="chat-launch-away">{tr('app.pastChats.onTheServer')}</small>
              )}
            </button>
          </li>
        ))}
      </ul>
      {menu && (
        <ContextMenu
          label={tr('app.pastChats.chatActions', { name: menu.row.title })}
          at={menu.at}
          items={[
            { label: tr('app.pastChats.open'), shortcut: 'Enter', run: done(menu.row.go) },
            { label: tr('tree.forgetChat'), separated: true, run: menu.row.forget },
          ]}
          close={() => setMenu(null)}
        />
      )}
    </>
  );
}
