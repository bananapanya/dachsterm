import { useTranslation } from '../lib/i18n';
import { useState } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuItem,
  type MenuPoint,
} from '../components/ContextMenu';
import { Icon } from '../components/Icon';
import type { ChatProgram } from '../features/chat/chatPlaces';
import type { Profile } from '../lib/ipc';

/** A workspace a chat was opened in, as the connection tree lists it. */
export type RecentChat = {
  key: string;
  title: string;
  detail: string;
  program: ChatProgram;
  /** Whether a chat is open there now: going to it then shows that chat. */
  open: boolean;
  /** Shows the open chat there, or opens one. */
  go(): void;
  /** Opens another chat there even when one is open. */
  again(): void;
  forget(): void;
};

/** What the connection tree needs from the chat tabs. */
export type ChatShortcuts = {
  /**
   * Asks for a server folder, starting from `folder` when given, then opens the session as a chat
   * with its agent (AC.1).
   */
  ask(profile: Profile, folder?: string): void;
  /** Whether a double-click or Enter opens the session as a chat rather than a terminal (AC.6). */
  opens(profile: Profile): boolean;
  recent: RecentChat[];
};

/**
 * The connection tree's recent chat workspaces: one click goes back to where a chat was, without
 * finding the folder again. The ✕ only takes the row off the list.
 */
export function RecentChats({ rows }: { rows: RecentChat[] }) {
  const t = useTranslation();
  const [menu, setMenu] = useState<{ at: MenuPoint; row: RecentChat } | null>(null);
  const items = (row: RecentChat): MenuItem[] => [
    { label: row.open ? t('tree.goChat') : t('tree.openChat'), shortcut: 'Enter', run: row.go },
    ...(row.open ? [{ label: t('tree.newChat'), run: row.again }] : []),
    { label: t('tree.forgetChat'), separated: true, run: row.forget },
  ];
  return (
    <>
      <ul className="recent-chats" aria-label={t('tree.chats')}>
        {rows.map((row) => (
          <li key={row.key} className="recent-chat">
            <button
              className="recent-chat-target"
              onClick={row.go}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ at: { x: e.clientX, y: e.clientY }, row });
              }}
              onKeyDown={(e) => {
                if (!isMenuKey(e)) return;
                e.preventDefault();
                setMenu({ at: anchorBelow(e.currentTarget), row });
              }}
              title={t(row.open ? 'tree.chatGoHint' : 'tree.chatOpenHint', {
                place: `${row.program} · ${row.title} · ${row.detail}`,
              })}
            >
              <Icon name="chat" size={14} />
              <strong>{row.title}</strong>
              <span className="row-detail">{row.detail}</span>
              <small className="recent-chat-program">{row.program}</small>
              {row.open && <small className="recent-chat-open">{t('tree.chatOpen')}</small>}
            </button>
            <button
              className="recent-chat-forget"
              aria-label={t('tree.chatRemove', {
                name: row.title,
                detail: row.detail,
                program: row.program,
              })}
              title={t('tree.forgetChat')}
              onClick={row.forget}
            >
              <Icon name="close" size={12} />
            </button>
          </li>
        ))}
      </ul>
      {menu && (
        <ContextMenu
          label={t('tree.chatActions', { name: menu.row.title })}
          at={menu.at}
          items={items(menu.row)}
          close={() => setMenu(null)}
        />
      )}
    </>
  );
}
