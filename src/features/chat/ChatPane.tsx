import { richText, tr, useLocale } from '../../lib/i18n';
import {
  lazy,
  memo,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AuthPromptCard, HostKeyCard } from '../../components/ConnectionCards';
import { call } from '../../lib/ipc';
import { placeDetail, placeTitle } from './chatPlace';
import type { ChatSession } from './chatSession';
import { ApprovalCard, EditLines } from './ChatApproval';
import { ChatComposer } from './ChatComposer';
import { waitsForUser, type ChatAgent, type ChatItem, type ChatPhase } from './chatState';
import './chat.css';

// The Markdown renderer is its own chunk, loaded with the first reply.
const MarkdownPreview = lazy(() => import('../../components/MarkdownPreview'));

const waiting: Partial<Record<ChatPhase, string>> = {
  get starting() {
    return tr('chat.chatPane.startingAgent');
  },
};

function Reply({ text, streaming }: { text: string; streaming: boolean }) {
  return (
    <Suspense fallback={<p className="chat-plain">{text}</p>}>
      <MarkdownPreview text={text} className={`chat-markdown${streaming ? ' streaming' : ''}`} />
    </Suspense>
  );
}

const toolStates = {
  get running() {
    return tr('chat.chatPane.running');
  },
  get done() {
    return tr('chat.chatPane.completed');
  },
  get failed() {
    return tr('chat.chatPane.failed');
  },
} as const;

function Tool({
  item,
  agent,
}: {
  item: Extract<ChatItem, { kind: 'tool' }>;
  /** The subagent this call started, if it started one. */
  agent?: ChatAgent;
}) {
  const [open, setOpen] = useState(false);
  const hasBody = !!item.edit || !!item.output;
  return (
    <li className={`chat-step tool ${agent?.status ?? item.status}`}>
      <button
        type="button"
        className="chat-tool"
        aria-expanded={hasBody ? open : undefined}
        disabled={!hasBody}
        onClick={() => setOpen((v) => !v)}
      >
        <b>{agent ? tr('chat.chatPane.agent', { role: agent.role }) : item.name}</b>
        <span className="chat-tool-summary">{agent?.task ?? item.summary}</span>
        <span className="sr-only">{toolStates[agent?.status ?? item.status]}</span>
      </button>
      {agent && (
        <p className={`chat-subagent ${agent.status}`}>
          {agent.status === 'running' ? tr('chat.chatPane.subAgentIsWorking') : agent.summary}
        </p>
      )}
      {open && item.edit && <EditLines edit={item.edit} />}
      {open && item.output && <pre className="chat-output">{item.output}</pre>}
    </li>
  );
}

/** Copies one message. It says so for a moment, since the clipboard itself shows nothing. */
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="chat-copy"
      aria-label={done ? tr('chat.chatPane.copied') : tr('common.copy')}
      title={done ? tr('chat.chatPane.copied') : tr('common.copy')}
      onClick={() =>
        void call('clipboard_write_text', { text }).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {done ? (
          <path d="M3.5 8.5l3 3 6-7" />
        ) : (
          <>
            <rect x="5" y="5" width="8" height="8" rx="1.5" />
            <path d="M3 10.5V4a1 1 0 0 1 1-1h6.5" />
          </>
        )}
      </svg>
    </button>
  );
}

/**
 * One entry of the conversation. A reply arrives in many small pieces, and only the entry being
 * written is drawn again for each, however long the conversation is.
 */
const Item = memo(function Item({
  item,
  agent,
  session,
  offline,
}: {
  item: ChatItem;
  /** The subagent this entry's tool call started, if it started one. */
  agent?: ChatAgent;
  session: ChatSession;
  /** The connection is lost: an approval waits for it to come back. */
  offline: boolean;
}) {
  // The parent's redraw for a new language does not reach a memoized entry.
  useLocale();
  switch (item.kind) {
    case 'user':
      return (
        <li className="chat-you">
          {item.text}
          {item.files.length > 0 && (
            <span className="chat-you-files">
              {richText('chat.chatPane.attachment', { value1: item.files.join(', ') })}
            </span>
          )}
          <CopyButton text={item.text} />
        </li>
      );
    case 'agent':
      return (
        <li className="chat-step chat-reply">
          <Reply text={item.text} streaming={item.streaming} />
          {!item.streaming && <CopyButton text={item.text} />}
        </li>
      );
    case 'thinking':
      return (
        <li className={`chat-step quiet${item.seconds === null ? ' running' : ''}`}>
          {item.seconds === null
            ? tr('chat.chatPane.thinking')
            : tr('chat.chatPane.thoughtForSeconds', { seconds: item.seconds })}
        </li>
      );
    case 'tool':
      return <Tool item={item} agent={agent} />;
    case 'approval':
      return <ApprovalCard item={item} session={session} offline={offline} />;
    case 'notice':
      return (
        <li
          className={`chat-notice ${item.tone}`}
          role={item.tone === 'error' ? 'alert' : undefined}
        >
          {item.text}
        </li>
      );
  }
});

/** A conversation with the agent of a server or of this PC, in the manner of an editor's chat. */
export function ChatPane({
  session,
  again,
  cards,
}: {
  session: ChatSession;
  /** Opens another chat in the same place and folder; a window of its own has no tabs for it. */
  again?: () => void;
  /** What the chat's own login asks besides logging in: a key signature or Git credential. */
  cards?: ReactNode;
}) {
  const chat = useSyncExternalStore(session.subscribe, session.snapshot);
  const link = useSyncExternalStore(session.link.subscribe, session.link.snapshot);
  const thread = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const { place, folder, program } = session;
  const title = placeTitle(place);
  const last = chat.items.at(-1);
  // Follows new output unless the user has scrolled up to read.
  useLayoutEffect(() => {
    const view = thread.current;
    if (view && stuck.current) view.scrollTop = view.scrollHeight;
  }, [chat.items.length, last]);
  const offline = chat.phase === 'disconnected';
  const reconnecting = offline && link.status === 'connecting';
  const status = chat.phase === 'connecting' || reconnecting ? link.message : waiting[chat.phase];
  const working = chat.phase === 'working';
  // Not while the agent waits for the user, or while its reply is visibly being written.
  const busy = working && !waitsForUser(chat) && !(last?.kind === 'agent' && last.streaming);
  return (
    <section className="chat-pane" aria-label={tr('chat.chatPane.agentChat', { title })}>
      <header className="chat-head">
        <strong>{title}</strong>
        <span>{[program, placeDetail(place), folder].filter(Boolean).join(' · ')}</span>
        {again && (
          <button
            type="button"
            className="chat-icon chat-new"
            aria-label={tr('chat.chatPane.newChatAtSameLocation')}
            title={tr('chat.chatPane.newChatAtSameLocation')}
            onClick={again}
          >
            +
          </button>
        )}
      </header>
      <div
        className="chat-thread"
        ref={thread}
        onScroll={(e) => {
          const view = e.currentTarget;
          stuck.current = view.scrollHeight - view.scrollTop - view.clientHeight < 40;
        }}
      >
        <ol
          className="chat-column"
          aria-label={tr('chat.chatPane.conversation')}
          aria-live="polite"
        >
          {chat.items.map((item) => (
            <Item
              key={item.id}
              item={item}
              agent={
                item.kind === 'tool' ? chat.agents.find((a) => a.call === item.call) : undefined
              }
              session={session}
              offline={offline}
            />
          ))}
          {busy && (
            <li className="chat-step quiet running">
              {chat.stopping ? tr('chat.chatPane.stopping') : tr('chat.chatPane.connecting')}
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
      <ChatComposer session={session} chat={chat} />
    </section>
  );
}
