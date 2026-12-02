import { tr } from '../../lib/i18n';
import type { KubeSettings } from '../../lib/ipc';
import { stateNote } from './polling';

/** Mirrors `KubeState` in `kube/state.rs`, which is the only reader of kubectl's output. */
export type KubeState =
  | { kind: 'ready' }
  | { kind: 'kubectlMissing' }
  | { kind: 'configMissing' }
  | { kind: 'configUnreadable' }
  | { kind: 'authFailed' }
  | { kind: 'authPluginFailed'; message: string }
  | { kind: 'forbidden' }
  | { kind: 'contextMissing' }
  | { kind: 'unreachable' }
  | { kind: 'channelLimit' }
  | { kind: 'notFound' }
  | { kind: 'metricsMissing' }
  | { kind: 'timedOut' }
  | { kind: 'tooLarge' }
  | { kind: 'unknown'; message: string };

export type Detection = {
  state: KubeState;
  kubectl: string;
  kubeconfig: string;
  context: string;
  contexts: string[];
  namespaces: string[];
  namespacesForbidden: boolean;
  copyCommand?: string | null;
  saved?: KubeSettings | null;
};

export type DetectRequest =
  { mode: 'saved' } | { mode: 'scan' } | { mode: 'manual'; kubectl: string; kubeconfig: string };

/** What the tab shows while a session has no working settings yet. */
export type SetupStep = 'choose' | 'copy' | 'manual' | 'retry';

export function setupStep(detection: Detection, local = false): SetupStep {
  switch (detection.state.kind) {
    case 'ready':
    case 'forbidden':
    case 'unreachable':
    case 'contextMissing':
      return detection.contexts.length ? 'choose' : 'manual';
    // Making a copy with sudo is for a server. Here the user can only point at another file.
    case 'configUnreadable':
      return local ? 'manual' : 'copy';
    case 'authFailed':
      return local ? 'retry' : 'copy';
    case 'kubectlMissing':
    case 'configMissing':
      return 'manual';
    case 'authPluginFailed':
    case 'channelLimit':
    case 'notFound':
    case 'metricsMissing':
    case 'timedOut':
    case 'tooLarge':
    case 'unknown':
      return 'retry';
  }
}

/** A saved session opens at once. A cluster that is down right now does not need setting up again. */
export const opensDirectly = (detection: Detection) =>
  !!detection.saved && ['ready', 'unreachable'].includes(detection.state.kind);

/**
 * After the user made a copy and asked to check again, a single cluster leaves nothing to choose.
 * Several contexts still go through the choice.
 */
export const finishesAfterRecheck = (detection: Detection) =>
  detection.state.kind === 'ready' && detection.contexts.length === 1;

export type Guide = { title: string; body: string };

export function setupGuide(state: KubeState, local = false): Guide | null {
  switch (state.kind) {
    case 'ready':
      return null;
    case 'kubectlMissing':
      return {
        title: tr('kube.kubeModel.kubectlNotFound'),
        body: local
          ? tr('kube.kubeModel.notFoundInPathOr')
          : tr('kube.kubeModel.couldNotFindAShell'),
      };
    case 'configMissing':
      return {
        title: tr('kube.kubeModel.couldNotFindKubernetesConfiguration'),
        body: local
          ? tr('kube.kubeModel.enterThePathToYour')
          : tr('kube.kubeModel.enterTheServerPathIn'),
      };
    case 'configUnreadable':
      return {
        title: tr('kube.kubeModel.thisAccountDoesNotHave'),
        body: local
          ? tr('kube.kubeModel.checkFilePermissionsOrEnter')
          : tr('kube.kubeModel.createACopyOfThe'),
      };
    case 'authFailed':
      return {
        title: tr('kube.kubeModel.clusterAuthenticationFailed'),
        body: local
          ? tr('kube.kubeModel.theAuthenticationInformationInYour')
          : tr('kube.kubeModel.theConfigurationMayBeOutdated'),
      };
    case 'authPluginFailed':
      return {
        title: tr('kube.kubeModel.failedToExecuteTheAuthentication'),
        body: tr('kube.kubeModel.theAuthenticationProgramReferencedIn', { message: state.message }),
      };
    case 'forbidden':
      return {
        title: tr('kube.kubeModel.thisAccountDoesNotHavePermission'),
        body: tr('kube.kubeModel.onlyItemsWithAccessPermissions'),
      };
    case 'contextMissing':
      return {
        title: tr('kube.kubeModel.couldNotFindSavedContext'),
        body: tr('kube.kubeModel.yourKubeconfigMayHaveChanged'),
      };
    case 'unreachable':
      return {
        title: tr('kube.kubeModel.cannotConnectToTheCluster'),
        body: tr('kube.kubeModel.failedToConnectToThe', {
          value1: local ? tr('kube.kubeModel.thisComputer') : tr('kube.kubeModel.thisServer'),
        }),
      };
    case 'channelLimit':
      return {
        title: tr('kube.kubeModel.reachedTheServersConcurrentSession'),
        body: tr('kube.kubeModel.manyOperationsAreAlreadyRunning'),
      };
    // Only polling and the pod views report these; setup checks read too little to reach them.
    case 'notFound':
    case 'metricsMissing':
    case 'timedOut':
    case 'tooLarge':
      return { title: tr('kube.kubeModel.kubernetesQueryHasNotCompleted'), body: stateNote(state) };
    case 'unknown':
      return { title: tr('kube.kubeModel.failedToVerifyKubernetes'), body: state.message };
  }
}

/** `kubeconfig` is empty for commands such as `microk8s kubectl` that know their own. */
export const settingsFrom = (
  detection: Detection,
  context: string,
  namespace: string,
): KubeSettings => ({
  context,
  namespace,
  kubectl: detection.kubectl,
  kubeconfig: detection.kubeconfig,
  operate: false,
});

export type KubeDisplay = 'off' | 'workspace' | 'terminal';

/** Nothing takes over the tab until the connection is up: host keys and logins are in the terminal. */
export function kubeDisplay(facts: {
  workspace: 'terminal' | 'kubernetes' | undefined;
  opened: boolean;
  onTerminal: boolean;
  connected: boolean;
}): KubeDisplay {
  if (!facts.connected || !(facts.workspace === 'kubernetes' || facts.opened)) return 'off';
  return facts.onTerminal ? 'terminal' : 'workspace';
}

/** `fixed` is a session that always shows the workspace, so the menu has nothing to switch. */
export type KubeMenu = 'open' | 'close' | 'fixed';

export const kubeMenu = (workspace: 'terminal' | 'kubernetes' | undefined, opened: boolean) =>
  workspace === 'kubernetes' ? 'fixed' : opened ? 'close' : 'open';

export type KubeCopyResult = { blocked: string } | { typed: 'run' | 'wait' };

export function copyResultNote(result: KubeCopyResult) {
  if ('blocked' in result) return result.blocked;
  return result.typed === 'run'
    ? tr('kube.kubeModel.enterTheSudoPasswordIn')
    : tr('kube.kubeModel.commandEnteredInTheTerminal');
}

/** Fixed screens of the workspace, the first screen first. KV.3 and later fill the others. */
export const kubeScreens = [
  {
    id: 'tree',
    get label() {
      return tr('kube.kubeModel.tree');
    },
  },
  {
    id: 'dashboard',
    get label() {
      return tr('kube.kubeModel.dashboard');
    },
  },
  {
    id: 'problems',
    get label() {
      return tr('kube.kubeModel.issueList');
    },
  },
  {
    id: 'changes',
    get label() {
      return tr('kube.kubeModel.changeHistory');
    },
  },
  {
    id: 'ingress',
    get label() {
      return tr('kube.kubeModel.ingress');
    },
  },
  { id: 'ai', label: 'vLLM·GPU' },
  {
    id: 'board',
    get label() {
      return tr('kube.kubeModel.realTimeLogs');
    },
  },
  {
    id: 'logs',
    get label() {
      return tr('kube.kubeModel.logSearch');
    },
  },
] as const;
export type KubeScreen = (typeof kubeScreens)[number]['id'];

/** Where a workspace tab is between opening and showing a cluster. */
export type WorkspacePhase =
  | { name: 'detecting' }
  | { name: 'setup'; detection: Detection }
  /** `offline` says the saved cluster could not be reached when the tab opened. */
  | { name: 'open'; settings: KubeSettings; offline: boolean };
