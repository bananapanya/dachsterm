import { useEffect, useState } from 'react';
import {
  forgetChat,
  loadChatHistory,
  originOf,
  type ChatRecord,
} from '../features/chat/chatHistory';
import type { ChatOrigin } from '../features/chat/chatPlace';
import type { ChatWorkspace } from '../features/chat/chatPlaces';
import type { Described } from './ChatLauncher';
import type { ChatTarget } from './chatTarget';
import type { PastChat } from './PastChats';

/** The launcher's past chats (AC.9), read each time it opens so it shows chats closed since. */
export function usePastChats({
  reading,
  isOpen,
  resolve,
  describe,
  open,
}: {
  /** The launcher is open. */
  reading: boolean;
  /** Whether a chat is open in a tab under this history ID. */
  isOpen: (id: string) => boolean;
  resolve: (workspace: ChatWorkspace) => ChatTarget | null;
  describe: (workspace: ChatWorkspace) => Described | null;
  open: (target: ChatTarget, origin: ChatOrigin) => void;
}): PastChat[] {
  const [history, setHistory] = useState<ChatRecord[]>([]);
  useEffect(() => {
    if (!reading) return;
    let current = true;
    loadChatHistory().then(
      (rows) => current && setHistory(rows),
      // Outside the desktop app, or a store that cannot be read: the list stays empty.
      () => current && setHistory([]),
    );
    return () => {
      current = false;
    };
  }, [reading]);
  return history.flatMap((record): PastChat[] => {
    if (isOpen(record.id)) return [];
    const { profileId, folder, program } = record;
    const w: ChatWorkspace =
      profileId === null
        ? { kind: 'local', folder, program }
        : { kind: 'ssh', profileId, folder, program };
    const at = resolve(w);
    const described = describe(w);
    if (!at || !described) return [];
    return [
      {
        id: record.id,
        ...described,
        running: originOf(record).reopen,
        go: () => open(at, originOf(record)),
        forget: () => {
          setHistory((rows) => rows.filter((r) => r !== record));
          // A row that stays only comes back the next time the list is read.
          void forgetChat(record.id).catch(() => {});
        },
      },
    ];
  });
}
