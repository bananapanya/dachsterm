import type {
  ChatAgent,
  ChatChoice,
  ChatContext,
  ChatItem,
  ChatLimit,
  ChatTodo,
  ChatTurnUsage,
} from './chatTypes';

/** A chat's state and the pieces every change to it is built from (`chatState.ts`). */

/**
 * `connecting` until the login is done, `starting` while the agent launches, then `ready` and
 * `working` by turn. `disconnected` while a server's agent works on with no connection to it,
 * and `ended` once the agent itself is gone.
 */
export type ChatPhase = 'connecting' | 'starting' | 'ready' | 'working' | 'disconnected' | 'ended';
export type ChatState = {
  phase: ChatPhase;
  /** The agent's session, which continuing the chat needs (AC.9). Empty until it names one. */
  session: string;
  /** The folder the agent works in, as it names it. Empty until it does, or when it never does. */
  cwd: string;
  /** The place the conversation is at, which a later message goes back to (AC.13). */
  mark: string;
  /** The chat went back to `mark` and no reply has come since: an agent started now starts there. */
  rewound: boolean;
  /** The agent's own to-do list, as it last gave it. */
  todos: ChatTodo[];
  /** The model the agent reported. `chosen` is what the user picked since, until it reports. */
  model: string;
  chosen: string;
  offers: {
    models: ChatChoice[];
    commands: ChatChoice[];
    agents: ChatChoice[];
    /** The output styles, by the agent's names. Empty when it has none. */
    styles: string[];
  };
  /** The output style in use. */
  style: string;
  permissionMode: string;
  context: ChatContext | null;
  /** Subagents of this chat, newest last. */
  agents: ChatAgent[];
  account: { plan: string; email: string } | null;
  effort: string;
  /** Ultracode for this session, as last set from this chat. The agent does not report it. */
  ultracode: boolean;
  /** The session's cost and edits, and the account's usage windows. */
  usage: { cost: number; added: number; removed: number } | null;
  limits: ChatLimit[];
  lastTurn: ChatTurnUsage | null;
  items: ChatItem[];
  next: number;
  /** The user asked to stop the running turn, so its failure is not an error. */
  stopping: boolean;
  /** A key signature or Git credential the chat's own login waits on (AC.11). */
  signing: 'agentSign' | 'gitCredential' | null;
  /** When the running turn was sent from here. Null for a turn read back, whose start was not seen. */
  turnSince: number | null;
};

export const initialChat: ChatState = {
  phase: 'connecting',
  session: '',
  cwd: '',
  mark: '',
  rewound: false,
  todos: [],
  model: '',
  chosen: '',
  offers: { models: [], commands: [], agents: [], styles: [] },
  style: '',
  permissionMode: '',
  context: null,
  agents: [],
  account: null,
  effort: '',
  ultracode: false,
  usage: null,
  limits: [],
  lastTurn: null,
  items: [],
  next: 1,
  stopping: false,
  signing: null,
  turnSince: null,
};

export type Without<T> = T extends unknown ? Omit<T, 'id'> : never;

export function add(state: ChatState, item: Without<ChatItem>): ChatState {
  return {
    ...state,
    items: [...state.items, { ...item, id: state.next } as ChatItem],
    next: state.next + 1,
  };
}

/** Replaces the last item that matches, or leaves the state alone. */
export function updateLast<K extends ChatItem['kind']>(
  state: ChatState,
  kind: K,
  match: (item: Extract<ChatItem, { kind: K }>) => boolean,
  change: (item: Extract<ChatItem, { kind: K }>) => Extract<ChatItem, { kind: K }>,
): ChatState | null {
  for (let i = state.items.length - 1; i >= 0; i--) {
    const item = state.items[i];
    if (item.kind === kind && match(item as Extract<ChatItem, { kind: K }>)) {
      const items = state.items.slice();
      items[i] = change(item as Extract<ChatItem, { kind: K }>);
      return { ...state, items };
    }
  }
  return null;
}

export const withNotice = (state: ChatState, tone: 'info' | 'error', text: string) =>
  add(state, { kind: 'notice', tone, text });

/** Nothing is still being written, thought, run or asked once a turn or the chat is over. */
export function settle(state: ChatState, now = Date.now()): ChatState {
  return {
    ...state,
    items: state.items.map((item) =>
      item.kind === 'agent' && item.streaming
        ? { ...item, streaming: false }
        : item.kind === 'tool' && item.status === 'running'
          ? { ...item, status: 'failed' }
          : item.kind === 'approval' && item.status === 'pending'
            ? { ...item, status: 'expired' }
            : item.kind === 'thinking' && item.seconds === null
              ? { ...item, seconds: thought(item.started, now) }
              : item,
    ),
  };
}

export const thought = (started: number, now: number) =>
  Math.max(1, Math.round((now - started) / 1000));
