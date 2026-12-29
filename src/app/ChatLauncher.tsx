import { tr } from '../lib/i18n';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { Icon } from '../components/Icon';
import {
  chatPrograms,
  sameWorkspace,
  type ChatLaunch,
  type ChatProgram,
  type ChatWorkspace,
} from '../features/chat/chatPlaces';
import { placeTitle } from '../features/chat/chatPlace';
import type { ChatSession } from '../features/chat/chatSession';
import { chatSummary } from '../features/chat/chatStatus';
import { StatusBadge } from '../features/terminal/StatusBadge';
import { shortcutOf } from './actionCatalog';
import { ChatApprovals } from './ChatApprovals';
import { useWindowApprovals } from './chatApprovalWindows';
import { PastChats, type PastChat } from './PastChats';
import { focusWindow } from './windowFocus';
import './chatLauncher.css';

/** How a workspace reads in the launcher. */
export type Described = { title: string; detail: string; program: ChatProgram };
/** Where "new chat" would open now, or why it cannot. */
export type LaunchTarget = Described | { reason: string };

type Open = { id: string; session: ChatSession };

function OpenChat({ chat, current, go }: { chat: Open; current: boolean; go: () => void }) {
  const state = useSyncExternalStore(chat.session.subscribe, chat.session.snapshot);
  const summary = chatSummary(state);
  const { place, folder, program } = chat.session;
  return (
    <li>
      <button
        type="button"
        className="chat-launch-row"
        aria-current={current ? 'page' : undefined}
        onClick={go}
      >
        <strong>{placeTitle(place)}</strong>
        <span className="chat-launch-detail">{folder || tr('app.chatLauncher.defaultFolder')}</span>
        <small className="chat-launch-program">{program}</small>
        {summary && <StatusBadge summary={summary} />}
        {state.phase === 'disconnected' && !summary && (
          <small className="chat-launch-away">{tr('app.chatLauncher.connectionLost')}</small>
        )}
      </button>
    </li>
  );
}

/** Folders a chat opens in with one click. */
function Places({
  title,
  rows,
  done,
}: {
  title: string;
  rows: readonly (Described & { key: string; go(): void })[];
  done(run: () => void): () => void;
}) {
  if (!rows.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul aria-label={title}>
        {rows.map((row) => (
          <li key={row.key}>
            <button type="button" className="chat-launch-row" onClick={done(row.go)}>
              <strong>{row.title}</strong>
              <span className="chat-launch-detail">{row.detail}</span>
              <small className="chat-launch-program">{row.program}</small>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Waiting chats, counted on the title bar icon so they are seen with the popover closed. */
function useWaiting(chats: readonly Open[]) {
  const read = () =>
    chats.filter((c) => chatSummary(c.session.snapshot())?.state === 'blocked').length;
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
 * The title bar's chat entry (design §9.7): a new chat where the focused tab is or in a fixed
 * workspace, the recent workspaces, and the chats that are open. Ctrl/Cmd+Shift+A toggles it.
 */
export function ChatLauncher({
  open,
  setOpen,
  target,
  launch,
  setLaunch,
  choices,
  choose,
  favorites,
  describe,
  openNew,
  openAt,
  chats,
  focused,
  select,
  past,
}: {
  open: boolean;
  setOpen(open: boolean): void;
  target: LaunchTarget;
  launch: ChatLaunch;
  setLaunch(next: ChatLaunch): void;
  /** What can be fixed: the focused tab's workspace, then the recent ones. */
  choices: ChatWorkspace[];
  /** Asks for the computer and folder of a new chat (AC.14). */
  choose(): void;
  /** The folder favorites a chat can open in. */
  favorites: readonly (Described & { key: string; go(): void })[];
  describe(workspace: ChatWorkspace): Described | null;
  openNew(): void;
  openAt(workspace: ChatWorkspace): void;
  chats: readonly Open[];
  focused?: string;
  select(id: string): void;
  /** Chats of earlier runs of the app, not open now (AC.9). */
  past: PastChat[];
}) {
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const windows = useWindowApprovals();
  // A chat in a window of its own counts once it waits on an approval.
  const waiting = useWaiting(chats) + windows.length;
  useEffect(() => {
    if (!open) return;
    // What waits for an answer comes first, and so does the focus.
    const approval = root.current?.querySelector<HTMLElement>('.chat-approvals button');
    (approval ?? first.current)?.focus();
    const outside = (e: PointerEvent) => {
      // A past chat's menu opens outside the popover, over it.
      if ((e.target as Element).closest?.('.context-menu')) return;
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open, setOpen]);
  const label = waiting
    ? tr('app.chatLauncher.agentChatWaitingForInput', { waiting })
    : tr('app.chatLauncher.agentChat');
  const blocked = 'reason' in target;
  const { fixed } = launch;
  const fixedAt = fixed ? choices.findIndex((c) => sameWorkspace(c, fixed)) : -1;
  const recent = launch.recent.flatMap((w, i) => {
    const described = describe(w);
    return described ? [{ key: String(i), go: () => openAt(w), ...described }] : [];
  });
  const done = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <div
      ref={root}
      className="chat-launcher"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="header-icon"
        aria-label={label}
        title={`${label} · ${shortcutOf('chat.open')}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="chat" size={16} />
        {waiting > 0 && (
          <span className="chat-launch-count" aria-hidden="true">
            {waiting}
          </span>
        )}
      </button>
      {open && (
        <section
          className="chat-launch-popover"
          aria-label={tr('app.chatLauncher.agentChat')}
          tabIndex={-1}
        >
          <ChatApprovals
            chats={chats}
            windows={windows}
            select={(id) => done(() => select(id))()}
            // A window closed meanwhile drops its row by itself; there is nothing else to say.
            goToWindow={(label) => done(() => void focusWindow(label).catch(() => {}))()}
          />
          <button
            ref={first}
            type="button"
            className="chat-launch-new"
            disabled={blocked}
            onClick={done(openNew)}
          >
            <Icon name="plus" size={14} />
            <span>
              <strong>{tr('app.chatLauncher.newChat')}</strong>
              <span className="chat-launch-detail">
                {blocked ? target.reason : `${target.title} · ${target.detail}`}
              </span>
            </span>
          </button>
          <button type="button" className="chat-launch-row" onClick={done(choose)}>
            <Icon name="folder" size={14} />
            <span>{tr('app.chatLauncher.chooseFolder')}</span>
          </button>
          <fieldset className="chat-launch-mode">
            <legend>{tr('settings.agents')}</legend>
            {chatPrograms.map((program) => (
              <label key={program}>
                <input
                  type="radio"
                  name="chat-launch-program"
                  checked={launch.program === program}
                  onChange={() => setLaunch({ ...launch, program })}
                />
                <code>{program}</code>
              </label>
            ))}
          </fieldset>
          <fieldset className="chat-launch-mode">
            <legend>{tr('app.chatLauncher.newChatLocation')}</legend>
            <label>
              <input
                type="radio"
                name="chat-launch-mode"
                checked={launch.mode === 'follow'}
                onChange={() => setLaunch({ ...launch, mode: 'follow' })}
              />
              {tr('app.chatLauncher.followCurrentTab')}
            </label>
            <label>
              <input
                type="radio"
                name="chat-launch-mode"
                checked={launch.mode === 'fixed'}
                disabled={!choices.length}
                onChange={() =>
                  setLaunch({ ...launch, mode: 'fixed', fixed: launch.fixed ?? choices[0] })
                }
              />
              {tr('app.chatLauncher.pin')}
            </label>
          </fieldset>
          {launch.mode === 'fixed' && choices.length > 0 && (
            <select
              aria-label={tr('app.chatLauncher.pinWorkspace')}
              value={Math.max(0, fixedAt)}
              onChange={(e) => setLaunch({ ...launch, fixed: choices[Number(e.target.value)] })}
            >
              {choices.map((choice, i) => {
                const described = describe(choice);
                return (
                  described && (
                    <option key={i} value={i}>
                      {described.title} · {described.detail}
                    </option>
                  )
                );
              })}
            </select>
          )}
          <Places title={tr('app.chatLauncher.favorites')} rows={favorites} done={done} />
          <Places title={tr('app.chatLauncher.recentWorkspace')} rows={recent} done={done} />
          <h3>{tr('app.chatLauncher.openChat')}</h3>
          {chats.length ? (
            <ul aria-label={tr('app.chatLauncher.openChat')}>
              {chats.map((chat) => (
                <OpenChat
                  key={chat.id}
                  chat={chat}
                  current={chat.id === focused}
                  go={done(() => select(chat.id))}
                />
              ))}
            </ul>
          ) : (
            <p className="chat-launch-empty">{tr('app.chatLauncher.noOpenChats')}</p>
          )}
          <PastChats rows={past} done={done} />
        </section>
      )}
    </div>
  );
}
