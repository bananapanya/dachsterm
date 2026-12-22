import { tr } from '../lib/i18n';
import { useCallback, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { approvalTitle } from '../features/chat/ChatApproval';
import { EditLines } from '../features/chat/ChatEditLines';
import { chatName } from '../features/chat/chatPlace';
import type { ChatSession } from '../features/chat/chatSession';
import { canAllow, canDeny, pendingApprovals, type ApprovalRow } from './pendingApprovals';
import type { WindowApprovals } from './chatApprovalWindows';
import './chatApprovals.css';

type Open = { id: string; session: ChatSession };

/** How many approvals the chats of this window wait on, all together. */
function usePendingCount(chats: readonly Open[]) {
  const read = () =>
    chats.reduce((sum, c) => sum + pendingApprovals(c.session.snapshot()).length, 0);
  const subscribe = useCallback(
    (changed: () => void) => {
      const stops = chats.map((c) => c.session.subscribe(changed));
      return () => stops.forEach((stop) => stop());
    },
    [chats],
  );
  return useSyncExternalStore(subscribe, read);
}

/**
 * An answered row leaves the list and takes the focus with it, so the focus moves to what is left
 * of the popover: Esc still closes it and the next row is one Tab away.
 */
function keepFocus(e: MouseEvent<HTMLElement>) {
  const popover = e.currentTarget.closest<HTMLElement>('.chat-launch-popover');
  requestAnimationFrame(() => {
    if (!popover?.isConnected || popover.contains(document.activeElement)) return;
    const next = popover.querySelector<HTMLElement>('.chat-approvals button:enabled');
    (next ?? popover).focus();
  });
}

/** What a row asks. A plan is answered like a question, in its chat, but named as a plan. */
const titleOf = (row: Pick<ApprovalRow, 'tool' | 'question'>) =>
  row.question && row.tool !== 'ExitPlanMode'
    ? tr('chat.chatApproval.agentIsAsking')
    : approvalTitle(row.tool);

function Row({
  row,
  offline,
  answer,
  go,
}: {
  row: ApprovalRow;
  offline: boolean;
  answer(decision: 'allow' | 'deny'): void;
  go(): void;
}) {
  const [previewed, setPreviewed] = useState(false);
  const title = titleOf(row);
  const allowed = canAllow(row, { previewed, offline });
  // An edit whose change did not come with it, or a question, is answered in the chat itself.
  const inChat = row.question || (row.needsPreview && !row.edit);
  return (
    <li
      className="chat-approvals-row"
      role="group"
      aria-label={tr('chat.chatApproval.approvalRequestFor', { tool: row.tool })}
    >
      <span className="chat-approvals-title">{title}</span>
      {!row.question && row.summary && <code className="chat-approvals-what">{row.summary}</code>}
      {previewed && row.edit && <EditLines edit={row.edit} />}
      <div className="chat-approvals-actions">
        {row.needsPreview && row.edit && (
          <button type="button" aria-expanded={previewed} onClick={() => setPreviewed((v) => !v)}>
            {tr('app.chatApprovals.showChange')}
          </button>
        )}
        {!row.question && (
          <button
            type="button"
            className="primary"
            disabled={!allowed}
            title={
              row.needsPreview && !previewed && !inChat
                ? tr('app.chatApprovals.showChangeFirst')
                : undefined
            }
            onClick={(e) => {
              keepFocus(e);
              answer('allow');
            }}
          >
            {tr('app.chatApprovals.allow')}
          </button>
        )}
        {canDeny(row, offline) && (
          <button
            type="button"
            onClick={(e) => {
              keepFocus(e);
              answer('deny');
            }}
          >
            {tr('ssh.reject')}
          </button>
        )}
        {inChat && (
          <button type="button" onClick={go}>
            {tr('app.chatApprovals.answerInChat')}
          </button>
        )}
      </div>
    </li>
  );
}

/** One open chat's waiting approvals, answered the way its own cards answer them. */
function ChatGroup({ chat, go }: { chat: Open; go(): void }) {
  const state = useSyncExternalStore(chat.session.subscribe, chat.session.snapshot);
  const rows = pendingApprovals(state);
  if (!rows.length) return null;
  const offline = state.phase === 'disconnected';
  const name = chatName(chat.session);
  return (
    <li>
      <section className="chat-approvals-chat" aria-label={name}>
        <button type="button" className="chat-launch-row" onClick={go}>
          <strong>{name}</strong>
          <span className="chat-launch-detail">{chat.session.folder}</span>
          {offline && (
            <small className="chat-launch-away">{tr('app.chatLauncher.connectionLost')}</small>
          )}
        </button>
        <ul>
          {rows.map((row) => (
            <Row
              key={row.request}
              row={row}
              offline={offline}
              answer={(decision) => void chat.session.answer(row.request, decision)}
              go={go}
            />
          ))}
        </ul>
      </section>
    </li>
  );
}

/** A chat in a window of its own: its approvals are answered there, so the row goes there. */
function WindowGroup({ entry, go }: { entry: WindowApprovals; go(): void }) {
  return (
    <li>
      <section className="chat-approvals-chat" aria-label={entry.name}>
        <button type="button" className="chat-launch-row" onClick={go}>
          <strong>{entry.name}</strong>
          <span className="chat-launch-detail">{tr('app.chatApprovals.inItsWindow')}</span>
        </button>
        <ul>
          {entry.approvals.map((row) => (
            <li
              key={row.request}
              className="chat-approvals-row"
              role="group"
              aria-label={tr('chat.chatApproval.approvalRequestFor', { tool: row.tool })}
            >
              <span className="chat-approvals-title">{titleOf(row)}</span>
              {!row.question && row.summary && (
                <code className="chat-approvals-what">{row.summary}</code>
              )}
            </li>
          ))}
        </ul>
      </section>
    </li>
  );
}

/**
 * The approvals chats wait on, by chat (AW.8): there only while one waits. Allow and deny answer
 * once, as the chat's own card would; "for this chat" is offered only in the chat.
 */
export function ChatApprovals({
  chats,
  windows,
  select,
  goToWindow,
}: {
  chats: readonly Open[];
  windows: readonly WindowApprovals[];
  select(id: string): void;
  goToWindow(label: string): void;
}) {
  const pending = usePendingCount(chats);
  if (!pending && !windows.length) return null;
  const heading = tr('app.chatApprovals.waiting');
  return (
    <section className="chat-approvals" aria-label={heading}>
      <h3>{heading}</h3>
      <ul>
        {chats.map((chat) => (
          <ChatGroup key={chat.id} chat={chat} go={() => select(chat.id)} />
        ))}
        {windows.map((entry) => (
          <WindowGroup key={entry.window} entry={entry} go={() => goToWindow(entry.window)} />
        ))}
      </ul>
    </section>
  );
}
