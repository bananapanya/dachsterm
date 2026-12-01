/** A service's or pod's port opened on this PC (design IX.4). The backend owns the forward. */
import type { KubeState } from './kubeModel';
import { scopeOfGroup } from './logSearchModel';
import { stateNote } from './polling';

export type ForwardKind = 'service' | 'pod';
export type ForwardTarget = { namespace: string; kind: ForwardKind; name: string };

export type PortForward = {
  id: string;
  connectionId: string;
  target: ForwardTarget;
  /** The service or pod port the user chose. */
  port: number;
  /** On this PC, always on 127.0.0.1. */
  localPort: number;
  /** Through a temporary tunnel from the server's 127.0.0.1. */
  onServer: boolean;
};

export type ForwardRefusal = 'forbidden' | 'notFound' | 'noSuchPort';
export type ForwardStarted =
  | { kind: 'open'; forward: PortForward }
  | { kind: 'refused'; reason: ForwardRefusal }
  | { kind: 'blocked'; state: KubeState };

export type ForwardEnding =
  | { kind: 'closed' }
  | { kind: 'exited'; message: string }
  | { kind: 'disconnected' }
  | { kind: 'lost'; state: KubeState };
export type ForwardEnded = { id: string; ending: ForwardEnding };

export type TargetPort = { port: number; name: string; note: string };
export type PortsRead =
  { kind: 'ready'; ports: TargetPort[] } | { kind: 'blocked'; state: KubeState };

export const targetLabel = (target: ForwardTarget, port?: number) =>
  `${target.kind === 'service' ? 'svc' : 'pod'}/${target.name}${port ? `:${port}` : ''}`;

export const localAddress = (forward: PortForward) => `127.0.0.1:${forward.localPort}`;
export const localUrl = (forward: PortForward) => `http://127.0.0.1:${forward.localPort}/`;

/** Service groups exist only when the tree is grouped by service. */
export function serviceOfGroup(groupId: string): ForwardTarget | null {
  const scope = scopeOfGroup(groupId);
  if (scope?.kind !== 'service') return null;
  const at = scope.value.indexOf('/');
  return { namespace: scope.value.slice(0, at), kind: 'service', name: scope.value.slice(at + 1) };
}

const refusals: Record<ForwardRefusal, string> = {
  forbidden: '이 계정에는 포트 포워딩 권한(pods/portforward)이 없습니다.',
  notFound: '대상을 찾을 수 없습니다. 지워졌거나 이름이 바뀌었을 수 있습니다.',
  noSuchPort: '대상에 그 포트가 없습니다.',
};

/** Why a forward did not open. The words come from the app, never from the cluster. */
export function startNote(started: Exclude<ForwardStarted, { kind: 'open' }>) {
  if (started.kind === 'refused') return refusals[started.reason];
  if (started.state.kind === 'timedOut') return 'kubectl이 20초 안에 포워딩을 시작하지 못했습니다.';
  return stateNote(started.state) || '포트 포워딩을 시작하지 못했습니다.';
}

/** `null` when the user or the tab closed it, which needs no word. */
export function endingNote(forward: PortForward, ending: ForwardEnding): string | null {
  const label = targetLabel(forward.target, forward.port);
  switch (ending.kind) {
    case 'closed':
      return null;
    case 'exited':
      return `${label} 포워딩이 끝났습니다. ${ending.message}`;
    case 'disconnected':
      return `${label} 포워딩이 끝났습니다. 연결이 끊겼습니다.`;
    case 'lost':
      return `${label} 포워딩이 끝났습니다. ${stateNote(ending.state)}`;
  }
}

/** A typed port, or `null` while it is not a whole number in range. */
export function parsePort(text: string): number | null {
  if (!/^\d{1,5}$/.test(text.trim())) return null;
  const port = Number(text.trim());
  return port >= 1 && port <= 65535 ? port : null;
}

/** With one port there is nothing to choose; otherwise the user picks. */
export const firstChoice = (ports: TargetPort[]) => (ports.length === 1 ? ports[0].port : null);
