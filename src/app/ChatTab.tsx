import { useSyncExternalStore } from 'react';
import { chatName } from '../features/chat/chatPlace';
import type { ChatSession } from '../features/chat/chatSession';
import { chatSummary } from '../features/chat/chatStatus';
import { StatusBadge } from '../features/terminal/StatusBadge';
import { PlainTab } from './GroupTabBar';
import { tabKey } from './workspaceLayout';

/** An agent chat's tab in a group's tab bar: its name, and its state as a badge and a hint. */
export function ChatTab({
  chat,
  active,
  select,
  close,
}: {
  chat: { id: string; session: ChatSession };
  active: boolean;
  select: () => void;
  close: () => void;
}) {
  const state = useSyncExternalStore(chat.session.subscribe, chat.session.snapshot);
  const summary = chatSummary(state);
  return (
    <PlainTab
      tabKey={tabKey({ kind: 'chat', id: chat.id })}
      title={chatName(chat.session)}
      hint={summary?.detail || undefined}
      badge={summary && <StatusBadge summary={summary} />}
      active={active}
      select={select}
      close={close}
    />
  );
}
