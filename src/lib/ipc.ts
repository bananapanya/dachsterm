import { currentTranslation, getLocale, onLocaleChange, tr } from './i18n';
import { invoke, isTauri } from '@tauri-apps/api/core';
export type Profile = {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth: 'password' | 'key' | 'agent' | 'interactive';
  /** Telnet keeps no password: its login is typed in the terminal (CG.4). */
  protocol: 'ssh' | 'ftp' | 'ftps' | 'telnet' | 'serial';
  tlsCaPath: string;
  encoding: string;
  keyPath: string;
  jumpIds?: string[];
  tags?: string[];
  sortOrder?: number;
  groupId: string | null;
  favorite: boolean;
  timeout: number;
  keepalive: number;
  tmuxSession?: string;
  forwardAgent?: boolean;
  /** Built-in agent sources. Absent means the default: true, none, true. */
  forwardLoginKey?: boolean;
  forwardKeys?: ForwardKey[];
  forwardSystemAgent?: boolean;
  /** HTTPS Git credentials through the server's git. Off unless the form turns it on. */
  forwardGitCredentials?: boolean;
  /** What the tab shows after connecting. Absent means the terminal. */
  workspace?: 'terminal' | 'kubernetes';
  /** What a double-click opens (AC.6). Absent follows the app-wide chat setting. SSH only. */
  openAs?: 'terminal' | 'chat' | null;
  /** Filled by the first connection's detection. Only the backend writes it. */
  kube?: KubeSettings | null;
  lastConnected: number | null;
  hasSecret: boolean;
  /** The proxy the first TCP connection goes through. SSH without jump hosts only. */
  proxy?: Proxy | null;
  /** Which agent signs for `agent` logins and forwarding. Absent means `system`. */
  agentSource?: 'system' | 'pageant';
  /** An OpenSSH certificate for the key file. Empty uses `<key>-cert.pub` beside it. */
  certPath?: string;
  /** X11 forwarding to an X server the user runs. Off unless the form turns it on. */
  forwardX11?: boolean;
  /** Empty uses `DISPLAY` (macOS) or `localhost:0.0` (Windows). */
  x11Display?: string;
  /** A serial session's line settings (CG.5). Its device name is `host`. */
  serial?: SerialSettings | null;
};
export type SerialSettings = {
  baud: number;
  dataBits: 5 | 6 | 7 | 8;
  parity: 'none' | 'odd' | 'even';
  stopBits: 1 | 2;
  flow: 'none' | 'software' | 'hardware';
};
/** Only the backend sets `secretRef`; a form's value is ignored. */
export type NetworkProxy = {
  kind: 'http' | 'socks5';
  host: string;
  port: number;
  username: string;
  secretRef?: string | null;
};
/** A `ProxyCommand`: `%h`, `%p`, `%r`, `%n` and `%%` are replaced when it runs. */
export type CommandProxy = { kind: 'command'; command: string };
export type Proxy = NetworkProxy | CommandProxy;
/** Paths and names on the server; a kubeconfig's contents never reach the app. */
export type KubeSettings = {
  context: string;
  /** Empty means every namespace. */
  namespace: string;
  kubectl: string;
  kubeconfig: string;
  operate: boolean;
};
/** A tab on an SSH connection that is already open. `kube_terminal_open` runs a fixed command. */
export type PodTerminalLaunch =
  | {
      kind: 'podShell';
      connection: string;
      kube: KubeSettings;
      namespace: string;
      pod: string;
      container: string;
    }
  | {
      kind: 'podLogs';
      connection: string;
      kube: KubeSettings;
      namespace: string;
      pod: string;
      container: string;
      tail: number;
      /** A log search's keywords; the followed log is filtered by them. */
      keywords?: string;
    };
/** A key file the built-in agent offers. Only the backend sets `secretRef`. */
export type ForwardKey = { path: string; secretRef?: string | null };
/** A one-time start command for a new tab, given to `connect` and never saved. */
export type TerminalLaunch = { folder: string; command: string };
export type Group = { id: string; name: string; parentId?: string | null; sortOrder?: number };
export type Snapshot = { profiles: Profile[]; groups: Group[]; credentialWarning?: string | null };
export const desktop = isTauri();
let languageReady: Promise<void> | undefined;
/** Synchronize the native panels and legacy string IPC messages before starting other work. */
export function initializeNativeLanguage() {
  if (!desktop || languageReady) return;
  const sync = () => {
    const locale = getLocale();
    const previous = languageReady ?? Promise.resolve();
    languageReady = previous.then(() => invoke<void>('ui_set_locale', { locale })).catch(() => {});
    // A failed preference write must not disable other IPC commands.
  };
  sync();
  onLocaleChange(sync);
}
export function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!desktop) return Promise.reject(tr('lib.ipc.actualConnectionAndStorageAre'));
  return languageReady
    ? languageReady.then(() => invoke<T>(command, args))
    : invoke<T>(command, args);
}
/** `user@host`, or the host alone for a session saved without a user name (W.2). */
export const userAtHost = (p: Pick<Profile, 'username' | 'host'>) =>
  p.username ? `${p.username}@${p.host}` : p.host;
export const blankProfile = (): Profile => ({
  id: '',
  name: '',
  host: '',
  port: 22,
  username: '',
  auth: 'password',
  protocol: 'ssh',
  tlsCaPath: '',
  encoding: 'utf-8',
  keyPath: '',
  jumpIds: [],
  tags: [],
  sortOrder: 0,
  groupId: null,
  favorite: false,
  timeout: 15,
  keepalive: 15,
  lastConnected: null,
  hasSecret: false,
});
/** A message written for the user. Other Error objects stay generic in errorText. */
export class UserError extends Error {}
export function errorText(error: unknown) {
  if (typeof error === 'string') return error;
  return error instanceof UserError ? error.message : currentTranslation()('common.failed');
}
