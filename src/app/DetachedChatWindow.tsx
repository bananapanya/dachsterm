import { tr, useLocale } from '../lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { chatName, type ChatHandover } from '../features/chat/chatPlace';
import { chatPrograms, type ChatProgram } from '../features/chat/chatPlaces';
import { ChatSession } from '../features/chat/chatSession';
import { call, errorText, UserError } from '../lib/ipc';
import { useChatStatusReport } from './agentStatus';
import { closeWindow, closesTab } from './appShortcuts';
import { useChatApprovalsReport } from './chatApprovalWindows';
import { ChatCell } from './ChatCell';
import { TitleBar } from './TitleBar';
import { useChatActivity } from './useActivitySources';
import './detachedChat.css';
import { useTheme } from '../themes/useTheme';

/** What the main window handed over, checked before the chat is built on it. */
function isHandover(value: unknown, id: string): value is ChatHandover {
  const given = value as Partial<ChatHandover> | null;
  const place = given?.place;
  return (
    !!given &&
    given.id === id &&
    (place?.kind === 'local' || (place?.kind === 'ssh' && !!place.profile)) &&
    typeof given.folder === 'string' &&
    chatPrograms.includes(given.program as ChatProgram) &&
    Array.isArray(given.state?.items) &&
    (given.connection === null || typeof given.connection === 'string') &&
    Array.isArray(given.trusted)
  );
}

/**
 * A chat tab in a window of its own (AC.4). The agent runs on in the backend; this window reads
 * its output from where the tab stopped, reports waits and finished turns to the main window's
 * activity list and the OS, and ends the chat when it closes, as closing the tab would.
 */
export function DetachedChatWindow({ id }: { id: string }) {
  useTheme();
  useLocale();
  const [session, setSession] = useState<ChatSession | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    call<unknown>('chat_detached_info', { id })
      .then((given) => {
        if (!isHandover(given, id)) throw new UserError(tr('app.detachedChatWindow.unreadable'));
        if (current) setSession(ChatSession.adopt(given));
      })
      .catch((e) => current && setError(errorText(e)));
    return () => {
      current = false;
    };
  }, [id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!closesTab(e) || document.querySelector('dialog[open]')) return;
      // This window is its one tab.
      e.preventDefault();
      e.stopPropagation();
      closeWindow();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  const chats = useMemo(() => (session ? [{ id, session }] : []), [id, session]);
  useChatActivity(chats, id);
  useChatStatusReport(session);
  useChatApprovalsReport(session);
  return (
    <div className="app-shell">
      <TitleBar
        title={session ? chatName(session) : tr('app.detachedChatWindow.moving')}
        fail={setError}
      >
        <small className="title-note">{tr('app.detachedChatWindow.closingEndsTheChat')}</small>
      </TitleBar>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <div className="detached-chat">{session && <ChatCell session={session} />}</div>
    </div>
  );
}
