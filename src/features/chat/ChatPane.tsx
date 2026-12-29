import { tr } from '../../lib/i18n';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AuthPromptCard, HostKeyCard } from '../../components/ConnectionCards';
import { findItems, shownMatch, stepMatch } from './chatFind';
import { placeDetail, placeTitle } from './chatPlace';
import type { ChatSession } from './chatSession';
import { ChatComposer, type ChatTabActions } from './ChatComposer';
import { ChatFindBox } from './ChatFindBox';
import { Item } from './ChatItems';
import { useChatPrefs } from './chatPrefs';
import { placeOf, rowsOf } from './chatRows';
import { StepGroup } from './ChatSteps';
import { waitsForUser, type ChatAgent, type ChatItem, type ChatPhase } from './chatState';
import { durationText } from './chatText';
import { clearFound, markFound } from './findHighlight';
import { useThreadView } from './useThreadView';
import './chat.css';
import './chatThread.css';
import './chatView.css';

const waiting: Partial<Record<ChatPhase, string>> = {
  get starting() {
    return tr('chat.chatPane.startingAgent');
  },
};

const unfollowed = () => () => {};

/** How long the turn has run, once that is worth saying. It counts on by itself. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.round((now - since) / 1000);
  return seconds < 5 ? null : <span className="chat-elapsed"> {durationText(seconds)}</span>;
}

/** A conversation with the agent of a server or of this PC, in the manner of an editor's chat. */
export function ChatPane({
  session,
  tab,
  cards,
  visible = true,
}: {
  session: ChatSession;
  /** What the chat's tab does for it; a window of its own has no tabs. */
  tab?: ChatTabActions;
  /** What the chat's own login asks besides logging in: a key signature or Git credential. */
  cards?: ReactNode;
  /** A tab behind another draws nothing as the chat goes on. It is drawn once when it is shown. */
  visible?: boolean;
}) {
  const chat = useSyncExternalStore(visible ? session.subscribe : unfollowed, session.snapshot);
  const link = useSyncExternalStore(session.link.subscribe, session.link.snapshot);
  const { find: finding } = useSyncExternalStore(session.view.subscribe, session.view.snapshot);
  const pane = useRef<HTMLElement>(null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<number | null>(null);
  /** Counts the steps, so a step to the match already shown brings it back into view. */
  const [seek, setSeek] = useState(0);
  const { place, folder, program } = session;
  const { items } = chat;
  const title = placeTitle(place);
  const last = items.at(-1);
  const view = useThreadView(items.length, last);
  const { thread, column, start } = view;
  const agents = useMemo(() => {
    const byCall = new Map<string, ChatAgent>();
    for (const agent of chat.agents) byCall.set(agent.call, agent);
    return byCall;
  }, [chat.agents]);

  const prefs = useChatPrefs();
  const rows = useMemo(
    () => rowsOf(items.slice(start), prefs.detail),
    [items, start, prefs.detail],
  );
  const matches = useMemo(() => (finding ? findItems(items, query) : []), [finding, items, query]);
  const match = shownMatch(matches, chosen);
  const matchIndex = match === null ? -1 : items.findIndex((item) => item.id === match);
  /** The match and step last brought into view, so scrolling or older entries do not pull back. */
  const sought = useRef('');
  const show = useEffectEvent((index: number) => view.reveal(index));
  /** The match on screen: its own line, or among the steps its line unfolds to. */
  const matchAt = match === null ? null : placeOf(rows, match);
  const matchRow = matchAt?.row ?? -1;
  const matchStep = matchAt?.step ?? -1;
  const drawn = useEffectEvent(() => {
    const row = column.current?.children[matchRow];
    if (matchStep < 0) return row;
    return row?.querySelector('.chat-steps-list')?.children[matchStep] ?? row;
  });
  useLayoutEffect(() => {
    const key = `${match}:${seek}`;
    if (matchIndex < 0 || sought.current === key) return;
    // The window opens far enough back to draw the match first; this runs again once it has.
    if (matchIndex < start) return show(matchIndex);
    drawn()?.scrollIntoView({ block: 'center' });
    sought.current = key;
  }, [match, matchIndex, seek, start]);
  // Every drawing while finding: a reply being written is drawn again with new text nodes.
  useLayoutEffect(() => {
    const list = column.current;
    if (!list) return;
    list.querySelector('[data-found]')?.removeAttribute('data-found');
    if (!finding) return clearFound(session);
    markFound(session, list, query);
    drawn()?.setAttribute('data-found', '');
  });
  useEffect(() => () => clearFound(session), [session]);
  const closeFind = () => {
    session.view.set({ find: false });
    pane.current?.querySelector<HTMLElement>('.chat-composer textarea')?.focus();
  };

  const offline = chat.phase === 'disconnected';
  const entry = (item: ChatItem) => (
    <Item
      key={item.id}
      item={item}
      agent={item.kind === 'tool' ? agents.get(item.call) : undefined}
      session={session}
      offline={offline}
      found={item.id === match}
      rewindable={session.canRewind(item)}
      verbose={prefs.detail === 'verbose'}
    />
  );
  const reconnecting = offline && link.status === 'connecting';
  const status = chat.phase === 'connecting' || reconnecting ? link.message : waiting[chat.phase];
  const working = chat.phase === 'working';
  // Not while the agent waits for the user, or while its reply is visibly being written.
  const busy = working && !waitsForUser(chat) && !(last?.kind === 'agent' && last.streaming);
  return (
    <section
      ref={pane}
      className="chat-pane"
      data-width={prefs.width}
      aria-label={tr('chat.chatPane.agentChat', { title })}
      onKeyDown={(e) => {
        // With Shift too, the terminal's own search key, which has nothing to search here.
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.code !== 'KeyF') return;
        e.preventDefault();
        e.stopPropagation();
        if (!finding) return session.view.set({ find: true });
        const box = pane.current?.querySelector<HTMLInputElement>('.chat-find input');
        box?.focus();
        box?.select();
      }}
    >
      <header className="chat-head">
        <strong>{title}</strong>
        <span>{[program, placeDetail(place), folder].filter(Boolean).join(' · ')}</span>
        {tab && (
          <button
            type="button"
            className="chat-icon chat-new"
            aria-label={tr('chat.chatPane.newChatAtSameLocation')}
            title={tr('chat.chatPane.newChatAtSameLocation')}
            onClick={tab.again}
          >
            +
          </button>
        )}
      </header>
      <div className="chat-body">
        {finding && (
          <ChatFindBox
            query={query}
            setQuery={(next) => {
              setQuery(next);
              // The newest match as of now: a reply written later does not pull the view to it.
              setChosen(findItems(items, next).at(-1) ?? null);
            }}
            at={match === null ? 0 : matches.indexOf(match) + 1}
            total={matches.length}
            step={(back) => {
              setChosen(stepMatch(matches, match, back));
              setSeek((n) => n + 1);
            }}
            close={closeFind}
          />
        )}
        <div className="chat-thread" ref={thread} onScroll={view.onScroll}>
          {start > 0 && (
            <div className="chat-older">
              <button type="button" onClick={view.older}>
                {tr('chat.chatPane.showEarlier', { count: start })}
              </button>
            </div>
          )}
          <ol
            ref={column}
            className="chat-column"
            aria-label={tr('chat.chatPane.conversation')}
            // Reading back through the conversation is not news to be read out.
            aria-live={view.away ? 'off' : 'polite'}
          >
            {rows.map((row, index) =>
              row.kind === 'item' ? (
                entry(row.item)
              ) : (
                <StepGroup
                  key={`steps-${row.items[0].id}`}
                  items={row.items}
                  found={index === matchRow}
                >
                  {() => row.items.map(entry)}
                </StepGroup>
              ),
            )}
            {busy && (
              <li className="chat-step quiet running">
                {chat.stopping ? tr('chat.chatPane.stopping') : tr('chat.chatPane.connecting')}
                {!chat.stopping && chat.turnSince !== null && <Elapsed since={chat.turnSince} />}
              </li>
            )}
          </ol>
          {(link.hostKey || link.authPrompt) && (
            <div className="chat-cards">
              {link.hostKey && (
                <HostKeyCard
                  request={link.hostKey}
                  answer={(accept) => void session.link.trust(accept)}
                />
              )}
              {link.authPrompt && (
                <AuthPromptCard
                  key={link.authPrompt.challenge}
                  host={link.profile?.host ?? ''}
                  prompt={link.authPrompt}
                  reply={(responses) => session.link.reply(responses)}
                  cancel={session.cancelLogin}
                />
              )}
            </div>
          )}
          {cards}
          {status && (
            <p className="chat-status" role="status">
              {status}
            </p>
          )}
          {offline && !reconnecting && !link.hostKey && !link.authPrompt && (
            <div className="chat-reconnect">
              <button type="button" className="primary" onClick={session.reconnect}>
                {tr('chat.chatPane.reconnect')}
              </button>
            </div>
          )}
          {chat.phase === 'ended' && chat.session && (
            <div className="chat-reconnect">
              <button type="button" className="primary" onClick={() => void session.continueChat()}>
                {tr('chat.chatPane.continueConversation')}
              </button>
            </div>
          )}
        </div>
        {view.away && (
          <button
            type="button"
            className={`chat-latest${view.unseen ? ' unseen' : ''}`}
            onClick={view.toLatest}
          >
            {view.unseen ? tr('chat.chatPane.newBelow') : tr('chat.chatPane.toLatest')}
          </button>
        )}
      </div>
      <ChatComposer session={session} chat={chat} tab={tab} />
    </section>
  );
}
