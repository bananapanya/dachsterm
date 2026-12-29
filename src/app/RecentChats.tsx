import { useTranslation } from '../lib/i18n';
import type { ChatProgram } from '../features/chat/chatPlaces';
import type { Profile } from '../lib/ipc';
import type { FolderFavorite } from './folderFavorites';
import { ShortcutRows } from './ShortcutRows';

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
  /** What it would be kept as in the folder favorites. */
  at: FolderFavorite;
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
  /** Opens a chat at a folder favorite; null where none can run (AC.14). */
  at(favorite: FolderFavorite): (() => void) | null;
  recent: RecentChat[];
};

/**
 * The connection tree's recent chat workspaces: one click goes back to where a chat was, without
 * finding the folder again. The ✕ only takes the row off the list.
 */
export function RecentChats({
  rows,
  keep,
}: {
  rows: RecentChat[];
  /** Asks how to keep a chat's folder in the favorites. */
  keep: (favorite: FolderFavorite) => void;
}) {
  const t = useTranslation();
  return (
    <ShortcutRows
      label={t('tree.chats')}
      rows={rows.map((row) => ({
        key: row.key,
        icon: 'chat',
        title: row.title,
        detail: row.detail,
        badge: row.program,
        note: row.open ? t('tree.chatOpen') : undefined,
        hint: t(row.open ? 'tree.chatGoHint' : 'tree.chatOpenHint', {
          place: `${row.program} · ${row.title} · ${row.detail}`,
        }),
        go: row.go,
        menuLabel: t('tree.chatActions', { name: row.title }),
        items: () => [
          {
            label: row.open ? t('tree.goChat') : t('tree.openChat'),
            shortcut: 'Enter',
            run: row.go,
          },
          ...(row.open ? [{ label: t('tree.newChat'), run: row.again }] : []),
          { label: t('app.folderActions.addFavorite'), run: () => keep(row.at) },
          { label: t('tree.forgetChat'), separated: true, run: row.forget },
        ],
        removeLabel: t('tree.chatRemove', {
          name: row.title,
          detail: row.detail,
          program: row.program,
        }),
        removeTitle: t('tree.forgetChat'),
        remove: row.forget,
      }))}
    />
  );
}
