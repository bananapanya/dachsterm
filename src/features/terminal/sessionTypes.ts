import type { UiText } from '../../lib/i18n';
import type { SignEvent } from '../../lib/signRequests';
import type { AuthPrompt, HostKeyRequest } from '../../components/ConnectionCards';
import type { DirectoryHookStatus } from './directoryHook';
import type { GuideProgram } from './guideData';
import type { InbandNotice } from './inbandTransfer';

export type LocalTarget = {
  id: string;
  name: string;
  kind: 'shell' | 'wsl';
  follow: 'launch' | 'typed' | 'none';
};
export type { AgentSignRequest, GitCredentialRequest } from '../../lib/signRequests';
export type LocalCatalog = { targets: LocalTarget[]; warning: string | null };
export type SessionEvent =
  | { type: 'replay'; active: boolean }
  | AuthPrompt
  | SignEvent
  | InbandNotice
  | HostKeyRequest
  | { type: 'state'; status: string; message: UiText }
  | { type: 'data'; seq: number; bytes: number[] | Uint8Array };
export type SessionState = {
  status: string;
  message: UiText;
  hostKey: HostKeyRequest | null;
  authPrompt?: AuthPrompt | null;
  directory?: string | null;
  directoryHook?: DirectoryHookStatus;
  guideProgram?: GuideProgram | null;
  guideRun?: number;
  replaying?: boolean;
  /** A server's own address the user asked to open, waiting for their choice. */
  serverLink?: string;
  /** Output runs too fast to match highlight rules, so they wait. */
  highlightPaused?: boolean;
};
