import { call, errorText } from './ipc';

/**
 * A server, or a program in a local tab (`local`, DX.13), asks the app's agent to sign. Every text
 * field is already plain and short.
 */
export type AgentSignRequest = {
  type: 'agentSign';
  request: string;
  session: string;
  key: string;
  fingerprint: string;
  loginUser: string | null;
  namespace: string | null;
  /** The login's server, only once its host key signed this session (`session-bind`, S.7). */
  hostKey: string | null;
  /** `app`: a key file the app signs with. `system`: this PC's SSH agent signs. */
  source: 'app' | 'system';
  local: boolean;
  /** The key file is encrypted: allowing asks for its Passphrase on the card. */
  passphrase: boolean;
  seconds: number;
};
/** The server's git asks for an HTTPS credential. Every text field is already plain and short. */
export type GitCredentialRequest = {
  type: 'gitCredential';
  request: string;
  session: string;
  host: string;
  path: string | null;
  username: string | null;
  /** The server user's own Git helpers, which may keep the value after a push. */
  serverHelpers: string[];
  /** git in a WSL tab of this PC asks, not a server (DX.14). */
  local: boolean;
  seconds: number;
};
/** What a connection forwarding the agent or Git credentials sends besides its state. */
export type SignEvent =
  AgentSignRequest | GitCredentialRequest | { type: 'agentNotice'; message: string };

export type SignDecision = 'deny' | 'once' | 'connection';
/** `owner`: the connection or the local tab the request came on, which the reply command names. */
export type PendingSign = AgentSignRequest & { owner: string };
/** HTTPS Git credentials (DX.12) only come from a server, so `owner` is always a connection. */
export type PendingCredential = GitCredentialRequest & { owner: string };
/** Every request a pane answers on its card: a key signature or an HTTPS Git credential. */
export type PendingApproval = PendingSign | PendingCredential;
export type SignAnswer = { decision: SignDecision; passphrase?: string; remember?: boolean };
/** `agent_sign_reply`: done, or the card has to ask for the key's Passphrase. */
export type SignReply =
  | { kind: 'done'; notice: string | null }
  | { kind: 'passphrase'; reason: 'needed' | 'wrong' | 'stored' };
export type CredentialAnswer = {
  decision: SignDecision | 'input';
  username?: string;
  password?: string;
  remember?: boolean;
};
/** `git_credential_reply`: done, or the card asks the user to type the value, with new time. */
export type CredentialReply =
  | { kind: 'done'; notice: string | null }
  | { kind: 'input'; reason: 'chosen' | 'notFound'; seconds: number };

/**
 * Requests waiting for the user, oldest first: a terminal's (DX.6) or an agent chat's own login
 * (AC.11). The backend refuses a request by itself after `seconds`, so it also leaves this list
 * then. A request belongs to the connection or local tab it came on: a reconnect gets a new ID and
 * an old request can no longer be answered. `told` shows what an answer reports.
 */
export class SignRequests {
  private items: readonly PendingApproval[] = [];
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(private readonly told: (message: string) => void) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.items;
  private set(items: readonly PendingApproval[]) {
    this.items = items;
    this.listeners.forEach((listener) => listener());
  }
  add(request: AgentSignRequest | GitCredentialRequest, owner: string) {
    this.set([...this.items, { ...request, owner }]);
    this.expire(request.request, request.seconds);
  }
  /** The backend may give a request more time, for typing a value on its card. */
  private expire(request: string, seconds: number) {
    clearTimeout(this.timers.get(request));
    this.timers.set(
      request,
      setTimeout(() => this.drop(request), seconds * 1000),
    );
  }
  private drop(request: string) {
    clearTimeout(this.timers.get(request));
    this.timers.delete(request);
    if (this.items.some((item) => item.request === request))
      this.set(this.items.filter((item) => item.request !== request));
  }
  /**
   * A plain answer leaves the list at once, so a second press cannot answer twice. A request for
   * a locked key stays until the backend has its Passphrase.
   */
  async answer(item: PendingSign, answer: SignAnswer): Promise<SignReply | null> {
    const waits = item.passphrase && answer.decision !== 'deny';
    if (!waits) this.drop(item.request);
    try {
      const reply = await call<SignReply | undefined>('agent_sign_reply', {
        id: item.owner,
        request: item.request,
        ...answer,
      });
      if (reply?.kind === 'passphrase') return reply;
      this.drop(item.request);
      if (reply?.notice) this.told(reply.notice);
      return reply ?? null;
    } catch (error) {
      this.drop(item.request);
      this.told(errorText(error));
      return null;
    }
  }
  /**
   * Only a refusal leaves the list before the backend answers. An allow may open this PC's
   * sign-in window or turn the card into fields, so the request stays until it is done.
   */
  async answerCredential(
    item: PendingCredential,
    answer: CredentialAnswer,
  ): Promise<CredentialReply | null> {
    if (answer.decision === 'deny') this.drop(item.request);
    try {
      const reply = await call<CredentialReply | undefined>('git_credential_reply', {
        id: item.owner,
        request: item.request,
        ...answer,
      });
      if (reply?.kind === 'input') {
        this.expire(item.request, reply.seconds);
        return reply;
      }
      this.drop(item.request);
      if (reply?.notice) this.told(reply.notice);
      return reply ?? null;
    } catch (error) {
      this.drop(item.request);
      this.told(errorText(error));
      return null;
    }
  }
}

/** The request a pane shows: the oldest one on its current connection or local tab. */
export function currentSign(items: readonly PendingApproval[], owner: string) {
  return items.find((item) => item.owner === owner) ?? null;
}
