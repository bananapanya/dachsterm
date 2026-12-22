import { richText, tr, useLocale } from '../../lib/i18n';
import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { call } from '../../lib/ipc';
import type { ChatSession } from './chatSession';
import { ApprovalCard, EditLines } from './ChatApproval';
import type { ChatAgent, ChatItem } from './chatState';

// The Markdown renderer is its own chunk, loaded with the first reply.
const MarkdownPreview = lazy(() => import('../../components/MarkdownPreview'));

function Reply({ text, streaming }: { text: string; streaming: boolean }) {
  return (
    <Suspense fallback={<p className="chat-plain">{text}</p>}>
      <MarkdownPreview
        text={text}
        className={`chat-markdown${streaming ? ' streaming' : ''}`}
        // A block still being written is drawn again many times a second.
        copyCode={!streaming}
      />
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
  found,
}: {
  item: Extract<ChatItem, { kind: 'tool' }>;
  /** The subagent this call started, if it started one. */
  agent?: ChatAgent;
  /** Finding shows this entry: what was found may be in its folded output. */
  found: boolean;
}) {
  const [open, setOpen] = useState(false);
  const hasBody = !!item.edit || !!item.output;
  const shown = open || found;
  return (
    <li className={`chat-step tool ${agent?.status ?? item.status}`}>
      <button
        type="button"
        className="chat-tool"
        aria-expanded={hasBody ? shown : undefined}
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
      {shown && item.edit && <EditLines edit={item.edit} />}
      {shown && item.output && <pre className="chat-output">{item.output}</pre>}
    </li>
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
}: {
  item: ChatItem;
  /** The subagent this entry's tool call started, if it started one. */
  agent?: ChatAgent;
  session: ChatSession;
  /** The connection is lost: an approval waits for it to come back. */
  offline: boolean;
  /** Finding shows this entry now. */
  found: boolean;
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
      return <Tool item={item} agent={agent} found={found} />;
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
