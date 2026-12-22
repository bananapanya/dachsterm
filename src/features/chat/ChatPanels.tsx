import { richText, tr } from '../../lib/i18n';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { ChatSession } from './chatSession';
import type { ChatState } from './chatState';
import { RunGraph } from './RunGraph';
import {
  costText,
  effortDetail,
  effortLabel,
  effortLevels,
  limitLabel,
  modelLabel,
  modesOf,
  resetText,
  tokenText,
} from './chatText';

/**
 * A list over the composer. It closes on Escape or a press anywhere else. The chip that opened it
 * closes it by its own click, so a press on that chip is not one from outside.
 */
export function Popover({
  label,
  close,
  focus,
  children,
}: {
  label: string;
  close: () => void;
  /** What takes the focus instead of the list itself, such as a box to type in. */
  focus?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  // Escape reaches the list only with the focus in it, and a click in a Mac's WebView leaves the
  // focus where it was.
  useEffect(() => {
    const wanted = focus?.current;
    // A box that is disabled takes no focus, and Escape would then not reach the list.
    (wanted && !wanted.matches(':disabled') ? wanted : root.current)?.focus();
  }, [focus]);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const target = e.target as Element;
      if (root.current?.contains(target) || target.closest?.('.chat-chip[aria-expanded="true"]'))
        return;
      close();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [close]);
  return (
    <div
      ref={root}
      className="chat-popover"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(e) => {
        // Escape during a composition only gives the composition up.
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.stopPropagation();
          close();
        }
      }}
    >
      {children}
    </div>
  );
}

type Props = { session: ChatSession; chat: ChatState; close: () => void };

export function ModelPanel({ session, chat, close }: Props) {
  return (
    <Popover label={tr('chat.chatPanels.model')} close={close}>
      {chat.offers.models.map((m) => (
        <button
          key={m.value}
          type="button"
          className={m.label === modelLabel(chat) ? 'on' : undefined}
          onClick={() => {
            close();
            void session.setModel(m.value);
          }}
        >
          <b>{m.label}</b>
          <span className="chat-detail">{m.detail}</span>
        </button>
      ))}
    </Popover>
  );
}

/** How hard the agent thinks, and for Claude whether every turn is run as agent workflows. */
export function EffortPanel({ session, chat, close }: Props) {
  return (
    <Popover label={tr('chat.chatPanels.effortLevel')} close={close}>
      {effortLevels(chat).map((level) => (
        <button
          key={level}
          type="button"
          className={chat.effort === level ? 'on' : undefined}
          aria-pressed={chat.effort === level}
          onClick={() => {
            close();
            void session.setEffort(level);
          }}
        >
          <b>{effortLabel(level)}</b>
          <span className="chat-detail">{effortDetail(level)}</span>
        </button>
      ))}
      {session.program === 'claude' && (
        <label className="chat-switch">
          <span>
            <b>Ultracode</b>
            <span className="chat-detail">{tr('chat.chatPanels.applyAgentWorkflowsToAll')}</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={chat.ultracode}
            disabled={chat.phase !== 'ready'}
            onChange={(e) => void session.setUltracode(e.target.checked)}
            // Enter in a checkbox sends the form around it, which here is the prompt box.
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          />
        </label>
      )}
    </Popover>
  );
}

export function ModePanel({ session, chat, close }: Props) {
  return (
    <Popover label={tr('chat.chatPanels.permissionMode')} close={close}>
      {modesOf(session.program).map((mode) => (
        <button
          key={mode.value}
          type="button"
          className={[
            mode.value === chat.permissionMode ? 'on' : '',
            mode.risky ? 'risky' : '',
          ].join(' ')}
          onClick={() => {
            close();
            void session.setMode(mode.value);
          }}
        >
          <b>{mode.risky ? tr('chat.chatPanels.dangerous', { label: mode.label }) : mode.label}</b>
          <span className="chat-detail">{mode.detail}</span>
        </button>
      ))}
      <p className="chat-popover-note">{tr('chat.chatPanels.sshKeySignaturesAndGit')}</p>
    </Popover>
  );
}

function Bar({ percent }: { percent: number }) {
  return (
    <span className="chat-bar" aria-hidden="true">
      <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </span>
  );
}

export function UsagePanel({ chat, close }: Omit<Props, 'session'>) {
  return (
    <Popover label={tr('chat.chatPanels.accountUsage')} close={close}>
      {chat.account && (
        <p className="chat-popover-title">
          {chat.account.plan || tr('chat.chatPanels.apiKey')}
          {chat.account.email && <span className="chat-detail"> · {chat.account.email}</span>}
        </p>
      )}
      <ul className="chat-parts">
        {chat.limits.map((limit) => (
          <li key={limit.name} className="chat-limit">
            <span>{limitLabel(limit.name)}</span>
            <Bar percent={limit.percent} />
            <span>{Math.round(limit.percent)}%</span>
            <span className="chat-detail">{resetText(limit.resetsAt)}</span>
          </li>
        ))}
        {chat.usage && (
          <li>
            <span>{tr('chat.chatPanels.thisChat')}</span>
            <span>
              {richText('chat.chatPanels.lines', {
                value1: costText(chat.usage.cost),
                added: chat.usage.added,
                removed: chat.usage.removed,
              })}
            </span>
          </li>
        )}
      </ul>
    </Popover>
  );
}

/**
 * What fills the context window, as one bar cut where each part ends, and the parts under it with
 * the same colours (AC.13). What is free is the bar's empty end.
 */
function ContextGraph({ context }: { context: NonNullable<ChatState['context']> }) {
  const max = Math.max(context.max, 1);
  const share = (tokens: number) => Math.min(100, (tokens / max) * 100);
  let series = 0;
  const parts = context.parts.map((part) => ({ ...part, series: part.free ? -1 : series++ % 4 }));
  return (
    <>
      <div className="chat-context-bar" aria-hidden="true">
        {parts
          .filter((part) => !part.free && part.tokens > 0)
          .map((part) => (
            <span
              key={part.name}
              className={`series-${part.series}`}
              style={{ width: `${share(part.tokens)}%` }}
            />
          ))}
      </div>
      <ul className="chat-parts chat-context-parts">
        {parts.map((part) => (
          <li key={part.name} className={part.free ? 'free' : undefined}>
            <span>
              <i className={part.free ? undefined : `series-${part.series}`} aria-hidden="true" />
              {part.name}
            </span>
            <span>
              {tokenText(part.tokens)} · {share(part.tokens).toFixed(1)}%
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function ContextPanel({ chat, close }: Omit<Props, 'session'>) {
  if (!chat.context) return null;
  const { used, max, percentage } = chat.context;
  return (
    <Popover label={tr('chat.chatPanels.context')} close={close}>
      <p className="chat-popover-title">
        {richText('chat.chatPanels.context2', {
          value1: tokenText(used),
          value2: tokenText(max),
          percentage,
        })}
      </p>
      <ContextGraph context={chat.context} />
      {chat.lastTurn && (
        <>
          <p className="chat-popover-title">{tr('chat.chatPanels.lastTurn')}</p>
          <ul className="chat-parts">
            <li>
              <span>{tr('chat.chatPanels.cacheReadWrite')}</span>
              <span>
                {tokenText(chat.lastTurn.cacheRead)} · {tokenText(chat.lastTurn.cacheWrite)}
              </span>
            </li>
            <li>
              <span>{tr('chat.chatPanels.inputOutput')}</span>
              <span>
                {tokenText(chat.lastTurn.input)} · {tokenText(chat.lastTurn.output)}
              </span>
            </li>
          </ul>
        </>
      )}
    </Popover>
  );
}

/** The subagents' run graph, or what agents there are while none has run (AC.7). */
export function AgentsPanel({ chat, close }: Omit<Props, 'session'>) {
  return (
    <Popover label={tr('chat.chatPanels.subAgents')} close={close}>
      {chat.agents.length ? (
        <RunGraph agents={chat.agents} />
      ) : (
        <p className="chat-popover-note">
          {richText('chat.chatPanels.noSubAgentAvailableAvailable', {
            value1: chat.offers.agents.map((a) => a.label).join(', ') || tr('common.none'),
          })}
        </p>
      )}
    </Popover>
  );
}
