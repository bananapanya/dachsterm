import { tr } from '../../lib/i18n';
import type { Terminal } from '@xterm/xterm';
import { useSyncExternalStore } from 'react';
import type { ProgramSummary } from './programStatus';
import {
  currentSign,
  SignRequests,
  type AgentSignRequest,
  type GitCredentialRequest,
  type PendingApproval,
} from '../../lib/signRequests';
import { programNotifier } from './terminalNotify';

// The queue and its types live in lib, where an agent chat's own login (AC.11) uses them too.
export {
  currentSign,
  type CredentialAnswer,
  type CredentialReply,
  type PendingApproval,
  type PendingCredential,
  type PendingSign,
  type SignAnswer,
  type SignDecision,
  type SignReply,
} from '../../lib/signRequests';

type Host = {
  readonly terminal: Terminal;
  readonly profile: { name: string };
  readonly tabId: string;
  readonly connectionId: string;
  notice: (message: string) => void;
};

const waitingDetail = (item: { type: PendingApproval['type'] }) =>
  item.type === 'gitCredential'
    ? tr('terminal.agentSign.requestGitSignatureApproval')
    : tr('terminal.agentSign.requestKeySignatureApproval');

/** A terminal's requests, which also notify like a program waiting for input (AT.3). */
export class AgentSignQueue extends SignRequests {
  private notify?: ReturnType<typeof programNotifier>;
  constructor(private readonly host: Host) {
    super((message) => host.notice(message));
  }
  add(request: AgentSignRequest | GitCredentialRequest, owner: string) {
    super.add(request, owner);
    // A notification only when the user is not looking at this terminal.
    this.notify ??= programNotifier({
      terminal: this.host.terminal,
      sessionName: () => this.host.profile.name,
      tabId: this.host.tabId,
      connectionId: () => this.host.connectionId,
      replaying: () => false,
      notice: (message) => this.host.notice(message),
    });
    this.notify('blocked', waitingDetail(request));
  }
}

/** The card checks a typed value as the backend does: one line each, within the same limits. */
export function credentialProblem(username: string, password: string) {
  // eslint-disable-next-line no-control-regex
  const control = /[\u0000-\u001f\u007f-\u009f]/;
  if (!username || !password) return tr('terminal.agentSign.enterUsernameAndToken');
  if (control.test(username) || control.test(password))
    return tr('terminal.agentSign.enterUsernameAndTokenOn');
  if (new TextEncoder().encode(username).length > 256)
    return tr('terminal.agentSign.usernameIsTooLong');
  if (new TextEncoder().encode(password).length > 16384)
    return tr('terminal.agentSign.tokenIsTooLong');
  return null;
}

/** A waiting request reads like a program waiting for input, on the tab and in the agent list. */
export function signWaiting(
  items: readonly PendingApproval[],
  owner: string,
): ProgramSummary | null {
  const item = currentSign(items, owner);
  return item ? { state: 'blocked', detail: waitingDetail(item) } : null;
}

export function useSignWaiting(queue: AgentSignQueue, owner: string) {
  const items = useSyncExternalStore(queue.subscribe, queue.snapshot);
  return signWaiting(items, owner);
}

export const signSource = (request: AgentSignRequest) =>
  request.source === 'app'
    ? tr('terminal.agentSign.thisAppsKeyFile')
    : tr('terminal.agentSign.thisPcsSshAgent');

export const passphraseReason = {
  get needed() {
    return tr('terminal.agentSign.encryptedKeyFileEnterPassphrase');
  },
  get wrong() {
    return tr('terminal.agentSign.incorrectPassphrasePleaseReEnter');
  },
  get stored() {
    return tr('terminal.agentSign.failedToReadSavedPassphrase');
  },
} as const;

/** A local tab (DX.13) asks from a program on this PC, not from a server. */
export const signText = (request: AgentSignRequest) =>
  request.local
    ? {
        title: tr('terminal.agentSign.thisTabsProgramIsTrying'),
        where: tr('terminal.agentSign.tab'),
        allow: tr('terminal.agentSign.allowFor10MinutesIn'),
      }
    : {
        title: tr('terminal.agentSign.serverIsTryingToSign'),
        where: tr('terminal.agentSign.session'),
        allow: tr('terminal.agentSign.allowFor10MinutesInThis'),
      };

export function signPurpose(request: AgentSignRequest) {
  if (request.loginUser !== null)
    return tr('terminal.agentSign.loginToAnotherSshServer', { loginUser: request.loginUser });
  if (request.namespace !== null)
    return tr('terminal.agentSign.dataSigningPurpose', { namespace: request.namespace });
  return tr('terminal.agentSign.unknownSignaturePurpose');
}
