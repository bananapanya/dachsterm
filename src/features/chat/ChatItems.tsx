import { richText, tr, useLocale } from '../../lib/i18n';
import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { call } from '../../lib/ipc';
import type { ChatSession } from './chatSession';
import { ApprovalCard } from './ChatApproval';
import { EditCounts, EditLines } from './ChatEditLines';
import { Reply } from './ChatMarkdown';
import type { ChatAgent, ChatItem } from './chatState';
import { bodyIsProse, toolIcon, toolLabel } from './chatTools';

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
  found,
  verbose,
}: {
  item: Extract<ChatItem, { kind: 'tool' }>;
  /** The subagent this call started, if it started one. */
  agent?: ChatAgent;
  /** Finding shows this entry: what was found may be in its folded output. */
  found: boolean;
  /** The detailed view shows what a step did unless it was folded by hand. */
  verbose: boolean;
}) {
  const [folded, setOpen] = useState<boolean | null>(null);
  const hasBody = !!item.edit || !!item.output || !!item.body;
  const open = folded ?? verbose;
  const shown = open || found;
  return (
    <li className={`chat-step tool ${agent?.status ?? item.status}`}>
      <button
        type="button"
        className="chat-tool"
        aria-expanded={hasBody ? shown : undefined}
        disabled={!hasBody}
        onClick={() => setOpen(!open)}
      >
        <span className="chat-tool-icon">
          <Icon name={toolIcon(item.name)} size={13} />
        </span>
        <b>{agent ? tr('chat.chatPane.agent', { role: agent.role }) : toolLabel(item.name)}</b>
        <span className="chat-tool-summary">{agent?.task ?? item.summary}</span>
        {item.edit && <EditCounts edit={item.edit} />}
        <span className="sr-only">{toolStates[agent?.status ?? item.status]}</span>
      </button>
      {agent && (
        <p className={`chat-subagent ${agent.status}`}>
          {agent.status === 'running' ? tr('chat.chatPane.subAgentIsWorking') : agent.summary}
        </p>
      )}
      {shown &&
        item.body &&
        (bodyIsProse(item.name) ? (
          <div className="chat-tool-body">
            <Reply text={item.body} />
          </div>
        ) : (
          <pre className="chat-output">{item.body}</pre>
        ))}
      {shown && item.edit && <EditLines edit={item.edit} />}
      {shown && item.output && <pre className="chat-output">{item.output}</pre>}
    </li>
  );
}

/** The agent thinking. What it thought unfolds when it shows it, which it does not always. */
function Thinking({
  item,
  found,
  verbose,
}: {
  item: Extract<ChatItem, { kind: 'thinking' }>;
  found: boolean;
  verbose: boolean;
}) {
  const [folded, setOpen] = useState<boolean | null>(null);
  const open = folded ?? verbose;
  const running = item.seconds === null;
  const label = running
    ? tr('chat.chatPane.thinking')
    : tr('chat.chatPane.thoughtForSeconds', { seconds: item.seconds ?? 0 });
  if (!item.text) return <li className={`chat-step quiet${running ? ' running' : ''}`}>{label}</li>;
  const shown = open || found;
  return (
    <li className={`chat-step quiet${running ? ' running' : ''}`}>
      <button
        type="button"
        className="chat-tool"
        aria-expanded={shown}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {shown && <p className="chat-thought">{item.text}</p>}
    </li>
  );
}

/**
 * Goes back to before a message: asked once more in place, since what followed is forgotten.
 * The message's words return to the prompt box.
 */
function RewindButton({ id, session }: { id: number; session: ChatSession }) {
  const [asking, setAsking] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // The button pressed gives way to the question, and the question to the button: the focus
  // goes along, to the answer that changes nothing.
  const asked = useRef(false);
  useEffect(() => {
    if (asking) cancel.current?.focus();
    else if (asked.current) button.current?.focus();
    asked.current = asking;
  }, [asking]);
  if (asking)
    return (
      <span
        className="chat-rewind-ask"
        role="group"
        aria-label={tr('chat.chatPane.goBackToHere')}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          setAsking(false);
        }}
      >
        <span>{tr('chat.chatPane.forgetFromHere')}</span>
        <button type="button" className="primary" onClick={() => void session.rewind(id)}>
          {tr('chat.chatPane.goBack')}
        </button>
        <button ref={cancel} type="button" onClick={() => setAsking(false)}>
          {tr('common.cancel')}
        </button>
      </span>
    );
  return (
    <button
      ref={button}
      type="button"
      className="chat-copy chat-rewind"
      aria-label={tr('chat.chatPane.goBackToHere')}
      title={tr('chat.chatPane.goBackToHere')}
      onClick={() => setAsking(true)}
    >
      <Icon name="undo" size={12} />
    </button>
  );
}

/** Copies one message. It says so for a moment, since the clipboard itself shows nothing. */
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The entry may be gone from the screen before the moment is over.
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="chat-copy"
      aria-label={done ? tr('chat.chatPane.copied') : tr('common.copy')}
      title={done ? tr('chat.chatPane.copied') : tr('common.copy')}
      onClick={() =>
        void call('clipboard_write_text', { text }).then(() => {
          setDone(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setDone(false), 1500);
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
export const Item = memo(function Item({
  item,
  agent,
  session,
  offline,
  found,
  rewindable = false,
  verbose = false,
}: {
  item: ChatItem;
  /** The subagent this entry's tool call started, if it started one. */
  agent?: ChatAgent;
  session: ChatSession;
  /** The connection is lost: an approval waits for it to come back. */
  offline: boolean;
  /** Finding shows this entry now. */
  found: boolean;
  /** The conversation can go back to before this message (AC.13). */
  rewindable?: boolean;
  /** The detailed view: steps are unfolded from the start (AC.14). */
  verbose?: boolean;
}) {
  // The parent's redraw for a new language does not reach a memoized entry.
  useLocale();
  switch (item.kind) {
    case 'user':
      return (
        <li className="chat-you">
          {item.text}
          {item.pictures.length > 0 && (
            <span className="chat-you-pictures">
              {item.pictures.map((picture, index) => (
                <img key={index} src={picture} alt={tr('chat.chatPane.attachedPicture')} />
              ))}
            </span>
          )}
          {item.files.length > 0 && (
            <span className="chat-you-files">
              {richText('chat.chatPane.attachment', { value1: item.files.join(', ') })}
            </span>
          )}
          {rewindable && <RewindButton id={item.id} session={session} />}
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
      return <Thinking item={item} found={found} verbose={verbose} />;
    case 'tool':
      return <Tool item={item} agent={agent} found={found} verbose={verbose} />;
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
