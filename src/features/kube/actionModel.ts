import { tr } from '../../lib/i18n';
import type { KubeNode, KubePod } from './snapshotTypes';
import { ownerOf } from './tree';

/** Mirrors `OperateMode` in `kube/action.rs`, plus the two states before an answer is on screen. */
export type OperateMode = 'on' | 'off' | 'unavailable' | 'checking' | 'failed';

/** Mirrors `RolloutKind` in `kube/action.rs`. */
export type RolloutKind = 'deployment' | 'statefulSet' | 'daemonSet';
const rolloutKinds: Record<string, RolloutKind> = {
  Deployment: 'deployment',
  StatefulSet: 'statefulSet',
  DaemonSet: 'daemonSet',
};

/** Mirrors `Action` in `kube/action.rs`. */
export type KubeAction =
  | { kind: 'deletePod'; namespace: string; pod: string }
  | { kind: 'rolloutRestart'; namespace: string; workload: RolloutKind; name: string }
  | { kind: 'cordon'; node: string }
  | { kind: 'uncordon'; node: string };

/** Everything the confirmation shows, worked out before the user is asked. */
export type ActionPlan = {
  action: KubeAction;
  title: string;
  confirm: string;
  namespace: string;
  target: string;
  impact: string;
  /** Nothing brings it back: the confirmation says so more loudly. */
  permanent: boolean;
  done: string;
};

/** Why the write items are disabled; empty when they are not. */
export function blockedReason(mode: OperateMode): string {
  switch (mode) {
    case 'on':
      return '';
    case 'off':
      return tr('kube.actionModel.cannotWriteInViewMode');
    case 'unavailable':
      return tr('kube.actionModel.screensOpenedViaTabMenu');
    case 'checking':
      return tr('kube.actionModel.checkingOperatingMode');
    case 'failed':
      return tr('kube.actionModel.failedToReadOperatingMode');
  }
}

function deleteImpact(pod: KubePod): { impact: string; permanent: boolean } {
  const owner = ownerOf(pod);
  if (!owner) {
    return { impact: tr('kube.actionModel.noOwnedWorkloadsDeletionWill'), permanent: true };
  }
  const name = `${owner.kind}/${owner.name}`;
  if (owner.kind === 'Node')
    return {
      impact: tr('kube.actionModel.isAStaticPodOnly', { name }),
      permanent: false,
    };
  if (owner.kind === 'Job')
    return {
      impact: tr('kube.actionModel.hasNotFinishedYetA', { name }),
      permanent: false,
    };
  return {
    impact: tr('kube.actionModel.willRecreateANewPod', { name }),
    permanent: false,
  };
}

export function planDelete(pod: KubePod): ActionPlan {
  const target = `pod/${pod.name}`;
  return {
    action: { kind: 'deletePod', namespace: pod.namespace, pod: pod.name },
    title: tr('kube.actionModel.deletePod'),
    confirm: tr('common.delete'),
    namespace: pod.namespace,
    target,
    ...deleteImpact(pod),
    done: tr('kube.actionModel.requestToDeleteCheckThe', { target }),
  };
}

export type Rollout = { namespace: string; kind: string; workload: RolloutKind; name: string };

/** `ns:<namespace>/wl:<Kind>/<name>` from `workloadGroupId`, whatever the owner's kind. */
export function workloadOfGroup(id: string) {
  const found = /^ns:([^/]+)\/wl:([^/]+)\/([^/]+)$/.exec(id);
  return found ? { namespace: found[1], kind: found[2], name: found[3] } : null;
}

/** Owners other than these three have no rollout. */
export function rolloutOfGroup(id: string): Rollout | null {
  const found = workloadOfGroup(id);
  const workload = found && rolloutKinds[found.kind];
  return found && workload ? { ...found, workload } : null;
}

export function planRollout(rollout: Rollout, pods: number): ActionPlan {
  const { namespace, kind, workload, name } = rollout;
  const target = `${kind}/${name}`;
  return {
    action: { kind: 'rolloutRestart', namespace, workload, name },
    title: tr('kube.actionModel.rolloutRestart'),
    confirm: tr('kube.actionModel.restart'),
    namespace,
    target,
    impact: tr('kube.actionModel.replacePodsSequentiallyWithNew', { pods, kind }),
    permanent: false,
    done: tr('kube.actionModel.requestToRestartCheckThe', { target }),
  };
}

/** The group a node is grouped by. Below it the ids go on with `/ns:`, and those are not nodes. */
export const nodeNameOfGroup = (id: string) => /^node:([^/]+)$/.exec(id)?.[1] ?? null;

/** Each node offers the one change that would do something. */
export function planNode(node: Pick<KubeNode, 'name' | 'unschedulable'>): ActionPlan {
  const target = `node/${node.name}`;
  const base = { namespace: tr('kube.actionModel.clusterWide'), target, permanent: false };
  return node.unschedulable
    ? {
        ...base,
        action: { kind: 'uncordon', node: node.name },
        title: 'Uncordon',
        confirm: 'Uncordon',
        impact: tr('kube.actionModel.youCanNowRescheduleNew'),
        done: tr('kube.actionModel.requestToUncordonCheckThe', { target }),
      }
    : {
        ...base,
        action: { kind: 'cordon', node: node.name },
        title: 'Cordon',
        confirm: 'Cordon',
        impact: tr('kube.actionModel.noNewPodsWillBe'),
        done: tr('kube.actionModel.requestToCordonCheckThe', { target }),
      };
}
