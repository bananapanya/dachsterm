import { tr } from '../../lib/i18n';
import type { PodTerminalLaunch } from '../../lib/ipc';
import type { Detail, PodOverview, ShellCheck } from './detailTypes';
import { stateNote } from './polling';
import type { KubePod } from './snapshotTypes';
import { ownerOf } from './tree';

/** What a tab asks the app to open. `overview` is what the shell's end is later compared with. */
export type PodTerminalRequest = {
  launch: PodTerminalLaunch;
  title: string;
  pod: { namespace: string; name: string };
  overview: PodOverview | null;
};

export const shellTitle = (context: string, pod: string) => `${context} · ${pod}`;

export function shellNote(check: ShellCheck): string {
  switch (check.kind) {
    case 'ready':
      return '';
    case 'noShell':
      return tr('kube.podShell.cannotOpenShellContainerIs');
    case 'notRunning':
      return tr('kube.podShell.cannotOpenShellServerSession');
    case 'blocked':
      if (check.state.kind === 'channelLimit') return tr('kube.podShell.thisAccountDoesNotHave');
      if (check.state.kind === 'forbidden') return tr('kube.podShell.thisAccountDoesNotHaveExec');
      return tr('kube.podShell.failedToOpenShell', { value1: stateNote(check.state) });
  }
}

/** How the pod stands once its shell has ended. */
export type ShellLookup = 'same' | 'restarted' | 'gone' | 'unknown' | 'noConnection';

/**
 * `identity` is the pod when the shell opened; `detail` is `null` when even asking failed, which
 * is what happens once the SSH connection the tab was added to has ended.
 */
export function lookupAfterShell(
  identity: PodOverview | null,
  container: string,
  detail: Detail | null,
): ShellLookup {
  if (detail === null) return 'noConnection';
  if (detail.state.kind === 'notFound') return 'gone';
  if (detail.state.kind !== 'ready' || detail.data?.kind !== 'overview' || !identity)
    return 'unknown';
  const now = detail.data;
  if (now.deleting || now.uid !== identity.uid) return 'gone';
  const id = (pod: PodOverview) => pod.containers.find((c) => c.name === container)?.containerId;
  return id(now) === id(identity) ? 'same' : 'restarted';
}

/** Under this a failure means the shell never really started, so the message stays on screen. */
const SHORT_RUN_MS = 2000;

export type ShellEnd = 'close' | 'keep' | 'ask';

/** `exit` closes the tab whatever its exit code; a pod that went away asks first. */
export function shellEndAction(
  status: 'closed' | 'error',
  lookup: ShellLookup,
  ranMs: number,
): ShellEnd {
  if (lookup === 'noConnection') return 'close';
  if (lookup === 'gone' || lookup === 'restarted') return 'ask';
  if (status === 'closed') return 'close';
  if (lookup === 'same' && ranMs >= SHORT_RUN_MS) return 'close';
  return 'keep';
}

export function endNotice(lookup: ShellLookup, hasWorkload: boolean): string {
  if (lookup === 'restarted') return tr('kube.podShell.podHasBeenTerminatedNo');
  if (!hasWorkload) return tr('kube.podShell.podHasBeenTerminatedPress');
  return tr('kube.podShell.podHasBeenTerminatedNoOwning');
}

type OldPod = Pick<
  PodOverview,
  'namespace' | 'name' | 'created' | 'ownerKind' | 'ownerName' | 'labels'
>;

/** The newest ready pod of the same workload. A StatefulSet's new pod keeps the old name. */
export function replacementPod(pods: KubePod[], old: OldPod): KubePod | null {
  const owner = ownerOf(old);
  if (!owner) return null;
  const sameWorkload = (pod: KubePod) => {
    const found = ownerOf(pod);
    return found?.kind === owner.kind && found.name === owner.name;
  };
  const candidates = pods.filter(
    (pod) =>
      pod.namespace === old.namespace &&
      sameWorkload(pod) &&
      !pod.deleting &&
      pod.phase === 'Running' &&
      pod.containers.length > 0 &&
      pod.containers.every((c) => c.ready) &&
      !(pod.name === old.name && pod.created === old.created),
  );
  return candidates.sort((a, b) => b.created.localeCompare(a.created))[0] ?? null;
}
