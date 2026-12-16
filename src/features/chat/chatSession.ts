import { tr } from '../../lib/i18n';
import { Channel } from '@tauri-apps/api/core';
import { resumeLine } from '../../lib/agentResume';
import { call, errorText } from '../../lib/ipc';
import { LoginLink } from '../../lib/loginLink';
import { currentSign } from '../../lib/signRequests';
import { readablePath, withAttachments, type ChatAttachment } from './chatAttachments';
import { plainStart, rememberModels, type ChatStart } from './chatDefaults';
import { DraftBox } from './chatDraft';
import { ChatNotifier } from './chatNotifier';
import type { ChatHandover, ChatOrigin, ChatPlace } from './chatPlace';
import type { ChatProgram } from './chatPlaces';
import {
  applyChatEvent,
  withAnswered,
  canSend,
  initialChat,
  withDisconnected,
  withLinkEnded,
  withNotice,
  withReattached,
  withSent,
  type ChatEvent,
  type ChatState,
} from './chatState';
import { approvalScope } from './chatText';

const linkCommands = () => ({
  connect: 'chat_open',
  disconnect: 'chat_disconnect',
  connecting: tr('chat.chatSession.connectingToServer'),
});

/**
 * One chat tab (AC.1). Over SSH the agent runs detached on the server and the chat reaches it
 * through a terminal's connection or a login-only one of its own. When that connection is lost the
 * agent goes on, and `reconnect` attaches again where reading stopped (AC.9). On this PC the agent
 * is a child process of the app.
 */
export class ChatSession {
  /** The backend's name for this chat. It stays the same across connections and restarts. */
  readonly id: string;
  /** Read the server's runner again instead of starting one, on the first connection. */
  private reopening: boolean;
  /** The session the next start continues, empty for a new conversation. */
  private resume: string;
  /** Its own login, which forwards the agent and Git credentials; their notices join the chat. */
  readonly link = new LoginLink(linkCommands(), (text) => this.notice(text, 'info'));
  /** Text handed to the prompt box, which the user sends or not. */
  readonly drafts = new DraftBox();
  private state = initialChat;
  private readonly notifier = new ChatNotifier();
  /** What the user allowed "for this chat", by `approvalScope`. */
  private trusted = new Set<string>();
  /** Whether the backend has the agent, so a new connection attaches rather than starts. */
  private started = false;
  /** The SSH connection the agent is reached through now. */
  private connection: string | null = null;
  /** Events of an earlier reading, which may still arrive, are dropped by this token. */
  private reading = 0;
  /** Whether a turn was running when the connection was lost. */
  private wasWorking = false;
  private closed = false;

  constructor(
    readonly place: ChatPlace,
    readonly folder = '',
    readonly program: ChatProgram = 'claude',
    /** The mode, model and effort it starts with (AC.6). */
    readonly startWith: ChatStart = plainStart,
    origin?: ChatOrigin,
  ) {
    this.id = origin?.id ?? crypto.randomUUID();
    this.reopening = !!origin?.reopen;
    this.resume = origin?.session ?? '';
    this.state = { ...this.state, session: this.resume };
    this.link.subscribe(this.follow);
  }

  subscribe = this.notifier.subscribe;
  snapshot = () => this.state;
  private set(next: ChatState) {
    this.state = next;
    this.notifier.now();
  }

  open = () => {
    if (this.place.kind === 'local') return void this.start(null);
    this.connect();
  };
  /** A terminal's connection when one is up, else a login of the chat's own. */
  private connect() {
    if (this.place.kind !== 'ssh') return;
    const shared = this.place.via?.();
    if (!shared) return void this.link.open(this.place.profile);
    this.link.release();
    this.joined(shared);
  }
  /** Connects again after the connection was lost, and reads on from where it stopped. */
  reconnect = () => {
    if (this.state.phase === 'disconnected') this.connect();
  };
  /** Ends the agent, then lets go of the chat's own connection, which the ending needs. */
  close = () => {
    this.closed = true;
    this.reading++;
    // A start that failed half way may have left the agent; the backend ignores an unknown chat.
    // An agent out of reach because the chat is disconnected is left on the server (AC.9).
    void call('chat_close', { id: this.id })
      .catch(() => {})
      .finally(() => this.link.release());
  };
  /** Gives up a login that asks for something. A chat that was running stays, to try again. */
  cancelLogin = () => {
    this.link.release();
    if (!this.started) this.set(withLinkEnded(this.state, tr('chat.chatSession.loggedOut')));
  };

  private follow = () => {
    const { id, status, message } = this.link.snapshot();
    const signing = (id && currentSign(this.link.signs.snapshot(), id)?.type) || null;
    if (signing !== this.state.signing) this.set({ ...this.state, signing });
    if (status === 'connected' && id && this.connection !== id) this.joined(id);
    else if ((status === 'closed' || status === 'error') && id === this.connection) this.lost();
    else if ((status === 'closed' || status === 'error') && !this.started)
      // Before the agent started, an error is a login that failed rather than a lost connection.
      this.set(withLinkEnded(this.state, message, status === 'error' ? 'error' : 'info'));
    else if (status === 'error' && this.state.phase === 'disconnected')
      // A login to reconnect failed. The chat stays as it was, ready for another try.
      this.set(withNotice(this.state, 'error', message));
  };

  /** A connection is up: the agent starts on it, or, if it already runs, is attached again. */
  private joined(connection: string) {
    this.connection = connection;
    if (this.started) void this.attach(connection);
    else if (this.reopening) void this.reopen(connection);
    else void this.start(connection);
  }

  /** Reads a server chat from the history again from the start, where its runner still is. */
  private reopen(connection: string) {
    this.reopening = false;
    return this.begin('chat_reopen', (onEvent) => ({ id: this.id, connection, onEvent }));
  }

  /**
   * Continues the session in a new agent: after the agent ended, and when the server's log is
   * full. The old agent, if any is left, is closed first; the conversation stays on screen.
   */
  continueChat = async () => {
    if (this.closed || !this.state.session) return;
    this.reading++;
    await call('chat_close', { id: this.id }).catch(() => {
      // An agent already gone has nothing to close.
    });
    this.started = false;
    this.resume = this.state.session;
    if (this.place.kind === 'local') return void this.start(null);
    if (this.connection) return void this.start(this.connection);
    this.connect();
  };

  /**
   * Hands the conversation to a terminal, between turns (design §4): the runner is closed and the
   * line that continues the session in the agent's own screen comes back. Null when it cannot.
   */
  handOff = (): string | null => {
    const { phase, session } = this.state;
    const line = resumeLine(this.program, session);
    if (!line || (phase !== 'ready' && phase !== 'ended')) return null;
    this.close();
    return line;
  };

  /** The connection is gone. A server's agent goes on, so the chat waits to be attached again. */
  private lost() {
    if (this.closed || this.state.phase === 'disconnected' || this.state.phase === 'ended') return;
    this.wasWorking = this.state.phase === 'working';
    this.connection = null;
    this.reading++;
    this.set(withDisconnected(this.state));
  }

  /** A channel for one reading of the agent's output. A later reading silences it. */
  private channel() {
    const token = ++this.reading;
    const channel = new Channel<ChatEvent>();
    channel.onmessage = (event) => {
      if (this.reading !== token) return;
      if (event.kind === 'ended' && event.reason === 'disconnected') return this.lost();
      this.state = applyChatEvent(this.state, event);
      if (event.kind === 'textDelta') this.notifier.soon();
      else this.notifier.now();
      if (event.kind === 'logFull') void this.continueChat();
      // Codex names its models only in a chat; the settings offer the last list (AC.6).
      if (event.kind === 'capabilities' && this.program === 'codex') rememberModels(event.models);
      if (
        event.kind === 'approvalAsked' &&
        !event.questions.length &&
        this.trusted.has(approvalScope(event.tool, event.summary) ?? '')
      )
        void this.answer(event.request, 'allow', { auto: true });
      // The context use changes with every turn; the agent answers in its own time.
      if (event.kind === 'turnFinished' || event.kind === 'capabilities')
        void this.refreshContext();
    };
    return channel;
  }

  /** Starts the agent: on a server through `connection`, or on this PC when it is null. */
  private start(connection: string | null) {
    const { id, folder, program, startWith, resume } = this;
    const args = { id, folder, program, start: { ...startWith, resume } };
    if (connection)
      return this.begin('chat_start', (onEvent) => ({ ...args, connection, onEvent }));
    return this.begin('chat_start_local', (onEvent) => ({ ...args, onEvent }));
  }

  /** Runs `command`, which starts or reopens the agent to read into a new channel. */
  private async begin(
    command: string,
    args: (onEvent: Channel<ChatEvent>) => Record<string, unknown>,
  ) {
    this.set({ ...this.state, phase: 'starting' });
    // Taken before the channel, which cannot be made outside the desktop app.
    const token = this.reading + 1;
    try {
      await call(command, args(this.channel()));
      // Closed while starting: the backend had no chat to close then, so the agent is ended now.
      if (this.closed) return void call('chat_close', { id: this.id }).catch(() => {});
      this.started = true;
      if (this.reading === token && this.state.phase === 'starting')
        this.set({ ...this.state, phase: 'ready' });
    } catch (e) {
      if (this.reading === token)
        this.set(withNotice({ ...this.state, phase: 'ended' }, 'error', errorText(e)));
    }
  }

  private async attach(connection: string) {
    const token = this.reading + 1;
    // Output read next may end the turn at once, so the phase is set before reading starts.
    const before = this.state;
    this.set(withReattached(this.state, this.wasWorking));
    try {
      await call('chat_attach', { id: this.id, connection, onEvent: this.channel() });
    } catch (e) {
      if (this.reading !== token) return;
      this.connection = null;
      this.set(withNotice(before, 'error', errorText(e)));
    }
  }

  private refreshContext = async () => {
    if (!this.live()) return;
    const id = this.id;
    // Not worth a message in the conversation: the indicators just keep their last values.
    await call('chat_context', { id }).catch(() => {});
    await call('chat_usage', { id }).catch(() => {});
  };

  /** Whether the agent can be reached now. */
  private live() {
    return this.started && (this.place.kind === 'local' || this.connection !== null);
  }

  /** A request that changes a setting: `shown` at once, `undone` if the agent was not reached. */
  private async request(
    command: string,
    args: Record<string, unknown>,
    shown: Partial<ChatState> = {},
    undone: Partial<ChatState> = {},
  ) {
    this.set({ ...this.state, ...shown });
    try {
      await call(command, { id: this.id, ...args });
    } catch (e) {
      this.set(withNotice({ ...this.state, ...undone }, 'error', errorText(e)));
    }
  }
  private settable = () => this.live() && this.state.phase !== 'ended';

  /** Changes the effort for the next turns. */
  setEffort = async (level: string) => {
    if (!this.settable()) return;
    const undone = { effort: this.state.effort };
    await this.request('chat_set_effort', { level }, { effort: level }, undone);
  };

  /** Ultracode runs as a short turn of its own, so it waits until no turn is running. */
  setUltracode = async (on: boolean) => {
    if (!this.live() || this.state.phase !== 'ready') return;
    const undone = { ultracode: !on, phase: 'ready' } as const;
    await this.request('chat_set_ultracode', { on }, { ultracode: on, phase: 'working' }, undone);
  };

  /**
   * Answers an approval: allow once, allow for this chat, refuse, or answer a question with
   * `answers` (question to chosen labels).
   */
  answer = async (
    request: string,
    decision: 'allow' | 'chat' | 'deny',
    extra: { auto?: boolean; answers?: Record<string, string> } = {},
  ) => {
    const id = this.id;
    const item = this.state.items.find((i) => i.kind === 'approval' && i.request === request);
    if (!this.live() || item?.kind !== 'approval' || item.status !== 'pending') return;
    const scope = decision === 'chat' ? approvalScope(item.tool, item.summary) : null;
    if (scope) this.trusted.add(scope);
    const allow = decision !== 'deny';
    const answer = extra.answers ? Object.values(extra.answers).join(' · ') : '';
    this.set(
      withAnswered(this.state, request, allow ? 'allowed' : 'denied', { auto: extra.auto, answer }),
    );
    try {
      await call('chat_answer', { id, request, allow, answers: extra.answers ?? null });
    } catch (e) {
      this.set(withNotice(this.state, 'error', errorText(e)));
    }
  };

  /** Changes the permission mode. The agent confirms it, or the chat says why not. */
  setMode = async (mode: string) => {
    if (this.settable()) await this.request('chat_set_mode', { mode });
  };

  /** Switches the model for the next turns. A refusal comes back as a problem in the chat. */
  setModel = async (model: string) => {
    if (!this.settable()) return;
    await this.request('chat_set_model', { model }, { chosen: model }, { chosen: '' });
  };

  /** Stops the running turn. The agent stays for the next message. */
  interrupt = async () => {
    if (!this.live() || this.state.phase !== 'working') return;
    await this.request('chat_interrupt', {}, { stopping: true }, { stopping: false });
  };

  /** False when the message could not be handed over; the reason is in the conversation. */
  send = async (text: string, attachments: ChatAttachment[] = []) => {
    const id = this.id;
    if (!this.live() || !canSend(this.state) || (!text.trim() && !attachments.length)) return false;
    const before = this.state.phase;
    const names = attachments.map((a) => a.name);
    this.set(withSent(this.state, text, names));
    try {
      const paths: string[] = [];
      const remote = this.place.kind === 'ssh';
      for (const attachment of attachments)
        paths.push(await readablePath(attachment, remote, this.connection));
      await call('chat_send', { id, text: withAttachments(text, paths) });
      return true;
    } catch (e) {
      this.set(withNotice({ ...this.state, phase: before }, 'error', errorText(e)));
      return false;
    }
  };

  /** Whether the tab can move to a window of its own (AC.4): its agent runs. */
  movable = () => this.started && !this.closed;
  /** Says in the conversation why something done to the tab failed, or what the link reports. */
  notice = (text: string, tone: 'info' | 'error' = 'error') =>
    this.set(withNotice(this.state, tone, text));

  /** What the window the tab moves to needs to go on where the tab is (AC.4). */
  handOver = (): ChatHandover => ({
    id: this.id,
    place: this.place.kind === 'ssh' ? { kind: 'ssh', profile: this.place.profile } : this.place,
    folder: this.folder,
    program: this.program,
    startWith: this.startWith,
    state: { ...this.state, signing: null },
    connection: this.connection,
    trusted: [...this.trusted],
  });

  /** The tab moved: it lets go of the chat and of its login without ending either. */
  moved = () => {
    this.closed = true;
    this.reading++;
    this.link.handOver();
  };

  /** The chat in the window it moved to, reading on where the tab stopped (AC.4). */
  static adopt(given: ChatHandover): ChatSession {
    const { id, place, folder, program, startWith, state } = given;
    const origin = { id, reopen: false, session: state.session };
    const session = new ChatSession(place, folder, program, startWith, origin);
    session.state = state;
    session.started = true;
    session.trusted = new Set(given.trusted);
    session.wasWorking = state.phase === 'working';
    // A server chat that was disconnected waits for "reconnect", as it did in the tab.
    if (place.kind === 'local') void session.attach('');
    else if (given.connection) session.joined(given.connection);
    return session;
  }
}
