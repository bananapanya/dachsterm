import { onLocaleChange, tr } from '../../lib/i18n';
import type { ChatEvent, ChatItem } from './chatTypes';
import { withAgentEvent } from './chatAgents';
import { add, settle, thought, updateLast, withNotice, type ChatState } from './chatCore';

export type * from './chatTypes';
export { initialChat, withNotice } from './chatCore';
export type { ChatPhase, ChatState } from './chatCore';

/** What the agent shows of its thinking at most; the rest is its own to keep. */
const maxThinking = 16_000;

/**
 * A tool call ends the reply written before it, and nothing else: other calls started with it run
 * on beside it, and an approval waits until its own call is over.
 */
function endReply(state: ChatState): ChatState {
  return (
    updateLast(
      state,
      'agent',
      (i) => i.streaming,
      (i) => ({ ...i, streaming: false }),
    ) ?? state
  );
}

/**
 * The call an approval was for is over, so the approval is too. One still pending was answered
 * where this chat did not see it: before the app restarted, or by the agent's own rules.
 */
function settleApproval(state: ChatState, call: string, ok: boolean): ChatState {
  if (!call) return state;
  return (
    updateLast(
      state,
      'approval',
      (i) => i.call === call && i.status === 'pending',
      (i) => ({ ...i, status: ok ? 'allowed' : 'settled' }),
    ) ?? state
  );
}

function buildEndings(): Record<
  Extract<ChatEvent, { kind: 'ended' }>['reason'],
  [string, 'info' | 'error']
> {
  return {
    exited: [tr('chat.chatState.agentTerminated'), 'error'],
    // Only a server's chat loses its connection, and it is not over then (`withDisconnected`).
    disconnected: [tr('chat.chatState.connectionLost'), 'info'],
    unreadable: [tr('chat.chatState.failedToReadAgentOutput'), 'error'],
  };
}
let endings = buildEndings();
onLocaleChange(() => {
  endings = buildEndings();
});

/**
 * The agent writes, thinks or uses a tool while the chat waits for a message: a turn began that no
 * message sent from here started. One handed over just as the turn before it ended does that, and
 * so does a background task of the agent's that reports back. The chat works until that turn ends,
 * so it can be stopped and is not moved or taken back under the agent.
 */
const inTurn = (state: ChatState, now: number): ChatState =>
  state.phase === 'ready' ? { ...state, phase: 'working', turnSince: now } : state;

/** `now` stamps thinking, so its length can be shown. */
export function applyChatEvent(given: ChatState, event: ChatEvent, now = Date.now()): ChatState {
  const begins =
    event.kind === 'textDelta' ||
    event.kind === 'text' ||
    event.kind === 'toolStarted' ||
    (event.kind === 'thinking' && !event.done);
  const state = begins ? inTurn(given, now) : given;
  switch (event.kind) {
    case 'started': {
      const { session, model } = event;
      // Another session's places mean nothing in this one.
      const other = state.session !== '' && state.session !== session;
      const place = other ? { mark: '', rewound: false } : {};
      return { ...state, ...place, session, model, cwd: event.cwd || state.cwd, chosen: '' };
    }
    // A message read back starts its turn, as one sent here does.
    case 'userText':
      return add(
        {
          ...state,
          phase: 'working',
          turnSince: state.phase === 'working' ? state.turnSince : null,
        },
        { kind: 'user', text: event.text, files: [], pictures: [], after: state.mark },
      );
    case 'todos':
      return { ...state, todos: event.items };
    case 'mark':
      return { ...state, mark: event.id, rewound: false };
    case 'logFull':
      return withNotice(state, 'info', tr('chat.chatState.logFull'));
    case 'capabilities':
      return {
        ...state,
        offers: {
          models: event.models,
          commands: event.commands,
          agents: event.agents,
          styles: event.styles ?? [],
        },
        // A style set at the start is answered after this, and the first turn confirms it.
        style: state.style || (event.outputStyle ?? ''),
        permissionMode: event.permissionMode,
        account: event.account,
      };
    case 'outputStyle':
      return { ...state, style: event.style };
    case 'effort':
      return { ...state, effort: event.level };
    case 'mode':
      return { ...state, permissionMode: event.mode };
    case 'usage':
      return {
        ...state,
        usage: { cost: event.cost, added: event.added, removed: event.removed },
        limits: event.limits.length ? event.limits : state.limits,
      };
    case 'limits':
      return { ...state, limits: event.limits };
    case 'turnUsage': {
      const { input, cacheRead, cacheWrite, output, cost } = event;
      return { ...state, lastTurn: { input, cacheRead, cacheWrite, output, cost } };
    }
    case 'context': {
      const { percentage, used, max, parts } = event;
      // Known here before the first turn names it.
      return {
        ...state,
        model: state.model || event.model,
        context: { percentage, used, max, parts },
      };
    }
    case 'agentStarted':
    case 'agentFinished':
    case 'agentStep':
    case 'agentStepDone':
      return { ...state, agents: withAgentEvent(state.agents, event, now) };
    case 'approvalAsked': {
      const { request, tool, summary, detail, edit, plan, questions } = event;
      return add(state, {
        kind: 'approval',
        request,
        call: event.call,
        tool,
        summary,
        detail,
        edit,
        plan,
        questions,
        status: 'pending',
        auto: false,
        answer: '',
      });
    }
    case 'problem':
      return withNotice({ ...state, chosen: '' }, 'error', event.text);
    case 'textDelta': {
      // The reply being written, even with a message or a notice after it: `text` replaces the
      // same one, and a second entry for the rest would leave the reply on screen twice.
      return (
        updateLast(
          state,
          'agent',
          (i) => i.streaming,
          (i) => ({ ...i, text: i.text + event.text }),
        ) ?? add(state, { kind: 'agent', text: event.text, streaming: true })
      );
    }
    case 'text':
      // The finished block replaces what was streamed for it, which may have missed pieces.
      return (
        updateLast(
          state,
          'agent',
          (i) => i.streaming,
          (i) => ({
            ...i,
            text: event.text,
            streaming: false,
          }),
        ) ?? add(state, { kind: 'agent', text: event.text, streaming: false })
      );
    case 'thinking':
      if (!event.done)
        return add(state, { kind: 'thinking', started: now, seconds: null, text: '' });
      return (
        updateLast(
          state,
          'thinking',
          (i) => i.seconds === null,
          (i) => ({ ...i, seconds: thought(i.started, now) }),
        ) ?? state
      );
    case 'thinkingDelta':
      return (
        updateLast(
          state,
          'thinking',
          (i) => i.seconds === null,
          (i) => ({ ...i, text: (i.text + event.text).slice(0, maxThinking) }),
        ) ?? state
      );
    case 'toolStarted':
      return add(endReply(state), {
        kind: 'tool',
        call: event.id,
        name: event.name,
        summary: event.summary,
        edit: event.edit,
        body: event.body,
        status: 'running',
        output: '',
      });
    case 'toolFinished':
      return settleApproval(
        updateLast(
          state,
          'tool',
          (i) => i.call === event.id,
          (i) => ({
            ...i,
            status: event.ok ? 'done' : 'failed',
            output: event.output,
          }),
        ) ?? state,
        event.id,
        event.ok,
      );
    case 'turnFinished': {
      const next: ChatState = {
        ...settle(state, now),
        phase: state.phase === 'ended' ? 'ended' : 'ready',
        stopping: false,
        turnSince: null,
      };
      if (event.ok) return next;
      if (state.stopping) return withNotice(next, 'info', tr('chat.chatState.stopped'));
      return withNotice(
        next,
        'error',
        tr('chat.chatState.operationFailed', { value1: event.detail ?? '' }).trim(),
      );
    }
    case 'ended': {
      if (event.reason === 'disconnected') return withDisconnected(state);
      const [text, tone] = endings[event.reason];
      return withNotice(
        { ...settle(state, now), phase: 'ended' },
        tone,
        event.detail ? `${text}\n${event.detail}` : text,
      );
    }
  }
}

/** The user's message, shown at once. The agent reads it when the current turn allows. */
export const withSent = (
  state: ChatState,
  text: string,
  files: string[] = [],
  now = Date.now(),
  pictures: string[] = [],
): ChatState =>
  add(
    // A message sent during a turn joins it, and the turn has run since its first one.
    { ...state, phase: 'working', turnSince: state.phase === 'working' ? state.turnSince : now },
    { kind: 'user', text, files, pictures, after: state.mark },
  );

/**
 * Whether the conversation can go back to before `item`: between turns, to a message whose place
 * the agent named, or to the first one of a conversation that began in this chat (`fresh`), which
 * starts it anew.
 */
export const rewindable = (state: ChatState, item: ChatItem, fresh: boolean) =>
  item.kind === 'user' &&
  (state.phase === 'ready' || state.phase === 'ended') &&
  (!!item.after || (fresh && state.items.find((i) => i.kind === 'user') === item));

/**
 * The conversation as it was before message `id` (AC.13): the message and what followed are gone
 * from the screen, as they will be from what the agent remembers. Null when there is no such
 * message. `session` is kept only when the agent can continue it from the place before.
 */
export function withRewound(state: ChatState, id: number): ChatState | null {
  const at = state.items.findIndex((item) => item.id === id && item.kind === 'user');
  const item = state.items[at];
  if (item?.kind !== 'user') return null;
  return {
    ...settle(state),
    items: state.items.slice(0, at),
    mark: item.after,
    rewound: item.after !== '',
    session: item.after ? state.session : '',
    todos: [],
    agents: [],
    turnSince: null,
    stopping: false,
  };
}

/** Messages are accepted during a turn too: the agent folds them into it (AC.0 measurement). */
export const canSend = (state: ChatState) => state.phase === 'ready' || state.phase === 'working';

/** The connection ended before the agent started: a failed login or a broken network. */
export function withLinkEnded(
  state: ChatState,
  message: string,
  tone: 'info' | 'error' = 'info',
): ChatState {
  if (state.phase === 'ended' || state.phase === 'disconnected') return state;
  return withNotice({ ...settle(state), phase: 'ended' }, tone, message);
}

/**
 * A server's agent lost its connection but goes on (AC.1 measurement). Nothing is settled: a reply,
 * a tool or an approval carries on from where it was once the chat is attached again.
 */
export function withDisconnected(state: ChatState): ChatState {
  if (state.phase === 'disconnected' || state.phase === 'ended') return state;
  return withNotice(
    { ...state, phase: 'disconnected', stopping: false },
    'info',
    tr('chat.chatState.connectionLostTheOperationWill'),
  );
}

/**
 * Attached again. A turn may have ended while away; its end comes with the output read next, so
 * until then the chat is taken to be working if it was, or if it waits for an answer.
 */
export function withReattached(state: ChatState, wasWorking: boolean): ChatState {
  if (state.phase !== 'disconnected') return state;
  const phase = wasWorking || waitsForUser(state) ? 'working' : 'ready';
  return withNotice({ ...state, phase }, 'info', tr('chat.chatState.reconnected'));
}

/**
 * Marks an approval as answered: allowed, refused, or allowed with a question's answer. `pending`
 * puts it back, for an answer that did not reach the agent.
 */
export function withAnswered(
  state: ChatState,
  request: string,
  status: 'allowed' | 'denied' | 'pending',
  extra: { auto?: boolean; answer?: string } = {},
): ChatState {
  return {
    ...state,
    items: state.items.map((item) =>
      item.kind === 'approval' && item.request === request ? { ...item, status, ...extra } : item,
    ),
  };
}

/** Whether the agent is waiting for the user. */
export const waitsForUser = (state: ChatState) =>
  state.items.some((item) => item.kind === 'approval' && item.status === 'pending');
