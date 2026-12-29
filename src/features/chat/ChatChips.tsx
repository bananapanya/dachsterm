import { tr } from '../../lib/i18n';
import type { ReactNode } from 'react';
import { ContextRing } from './ChatAttached';
import {
  AgentsPanel,
  ContextPanel,
  EffortPanel,
  ModelPanel,
  ModePanel,
  UsagePanel,
} from './ChatPanels';
import type { SendWay } from './chatPrefs';
import { SendPanel } from './ChatSendButtons';
import type { ChatSession } from './chatSession';
import type { ChatState } from './chatState';
import { effortLabel, effortLevels, limitLabel, modeLabel, modeOf, modelLabel } from './chatText';
import { ViewPanel } from './ChatViewPanel';
import { BranchPanel, FolderPanel } from './ChatWork';

/** The lists that open over the prompt box, one at a time. */
export type Panel =
  | 'model'
  | 'effort'
  | 'context'
  | 'agents'
  | 'mode'
  | 'usage'
  | 'folder'
  | 'branch'
  | 'view'
  | 'send';

/** The list that is open, if one is. */
export function ChatPanel({
  panel,
  session,
  chat,
  settings,
  send,
  close,
}: {
  panel: Panel | null;
  session: ChatSession;
  chat: ChatState;
  /** The window has the app's settings to go to. */
  settings: boolean;
  /** Sends what is typed in the way chosen from the list. */
  send: (way: SendWay) => void;
  close: () => void;
}) {
  const panelProps = { session, chat, close };
  switch (panel) {
    case 'model':
      return <ModelPanel {...panelProps} />;
    case 'effort':
      return <EffortPanel {...panelProps} />;
    case 'mode':
      return <ModePanel {...panelProps} />;
    case 'usage':
      return <UsagePanel chat={chat} close={close} />;
    case 'context':
      return <ContextPanel chat={chat} close={close} />;
    case 'agents':
      return <AgentsPanel chat={chat} close={close} />;
    case 'folder':
      return <FolderPanel {...panelProps} />;
    case 'branch':
      return <BranchPanel {...panelProps} />;
    case 'view':
      return <ViewPanel {...panelProps} settings={settings} />;
    case 'send':
      return <SendPanel send={send} close={close} />;
    case null:
      return null;
  }
}

/**
 * What the agent runs with, beside the send button: its subagents, permission mode, usage,
 * context, model and effort. Each opens its list.
 */
export function ChatChips({
  session,
  chat,
  open,
  toggle,
}: {
  session: ChatSession;
  chat: ChatState;
  open: Panel | null;
  toggle: (panel: Panel) => void;
}) {
  const known = !!chat.account;
  const running = chat.agents.filter((a) => a.status === 'running').length;
  const agentsText = running
    ? tr('chat.chatComposer.agentRunning', { running })
    : tr('chat.chatComposer.agent', { value1: chat.agents.length });
  const risky = modeOf(chat.permissionMode)?.risky;
  const shortLimit = chat.limits.find((l) => l.name === 'five_hour') ?? chat.limits[0];
  // The effort has a chip of its own when the model in use takes one, or Claude's Ultracode is on.
  const efforts = effortLevels(chat).length > 0 || (session.program === 'claude' && known);
  const level = [effortLabel(chat.effort), chat.ultracode && 'Ultracode']
    .filter(Boolean)
    .join(' · ');
  const effort = level || tr('chat.chatPanels.effort');
  /** Settings would go nowhere until the chat is attached again. */
  const off = chat.phase === 'ended' || chat.phase === 'disconnected';
  const chip = (name: Panel, label: string, children: ReactNode) => (
    <button
      type="button"
      className="chat-chip"
      aria-label={label}
      aria-expanded={open === name}
      disabled={off}
      onClick={() => toggle(name)}
    >
      {children}
    </button>
  );
  return (
    <>
      {known && chip('agents', agentsText, agentsText)}
      <span className="chat-spacer" />
      {chat.permissionMode &&
        chip(
          'mode',
          tr('chat.chatComposer.permissionMode', { value1: modeLabel(chat.permissionMode) }),
          <span className={risky ? 'chat-risky' : undefined}>
            {modeLabel(chat.permissionMode)}
          </span>,
        )}
      {shortLimit &&
        chip(
          'usage',
          tr('chat.chatComposer.usage', {
            value1: limitLabel(shortLimit.name),
            value2: Math.round(shortLimit.percent),
          }),
          `${limitLabel(shortLimit.name)} ${Math.round(shortLimit.percent)}%`,
        )}
      {chat.context &&
        chip(
          'context',
          tr('chat.chatComposer.contextUsed', { percentage: chat.context.percentage }),
          <>
            <ContextRing percentage={chat.context.percentage} />
            {chat.context.percentage}%
          </>,
        )}
      {(chat.model || chat.chosen) &&
        chip(
          'model',
          tr('chat.chatComposer.model', { value1: modelLabel(chat) }),
          modelLabel(chat),
        )}
      {efforts &&
        chip('effort', level ? tr('chat.chatComposer.effort', { level }) : effort, effort)}
    </>
  );
}
