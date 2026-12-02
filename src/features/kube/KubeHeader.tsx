import { tr } from '../../lib/i18n';
import type { ReactNode } from 'react';
import type { KubeSettings } from '../../lib/ipc';
import { kubeScreens, type KubeDisplay, type KubeScreen } from './kubeModel';
import { useLocalCluster } from './localCluster';
import { OpenPorts } from './OpenPorts';
import type { PortForwards } from './usePortForwards';

/** The workspace's screen tabs and the status at their end. */
export function KubeHeader({
  screen,
  display,
  openScreen,
  showTerminal,
  settings,
  mode,
  age,
  warning,
  liveLogs,
  problems,
  aiAvailable,
  forwards,
  setup,
}: {
  screen: KubeScreen;
  display: Exclude<KubeDisplay, 'off'>;
  openScreen: (id: KubeScreen) => void;
  showTerminal: () => void;
  /** `null` until the workspace is open. */
  settings: KubeSettings | null;
  /** The operate-mode control, which belongs next to what it applies to. */
  mode: ReactNode;
  age: string | null;
  warning: string | null;
  liveLogs: boolean;
  /** Shown on the problem tab only when there are any. */
  problems: number;
  /** The vLLM·GPU tab exists only where detection found something to show. */
  aiAvailable: boolean;
  forwards: PortForwards;
  /** The way back from the terminal while setup is unfinished; `null` otherwise. */
  setup: { note: string; busy: boolean; recheck: () => void } | null;
}) {
  const local = useLocalCluster();
  return (
    <div className="kube-header" role="tablist" aria-label={tr('kube.kubeHeader.kubernetesView')}>
      {kubeScreens
        .filter(({ id }) => id !== 'ai' || aiAvailable)
        .map(({ id, label }) => (
          <button
            key={id}
            role="tab"
            aria-selected={display === 'workspace' && screen === id}
            onClick={() => openScreen(id)}
          >
            {label}
            {id === 'board' && liveLogs && (
              <i
                className="kube-header-live"
                title={tr('kube.kubeHeader.receivingLogs')}
                aria-hidden="true"
              />
            )}
            {id === 'problems' && problems > 0 && (
              <span className="kube-header-count">{problems}</span>
            )}
          </button>
        ))}
      <span className="kube-header-divider" aria-hidden="true" />
      <button role="tab" aria-selected={display === 'terminal'} onClick={showTerminal}>
        {local ? tr('kube.kubeHeader.localTerminal') : tr('kube.kubeHeader.serverTerminal')}
      </button>
      <span className="kube-status">
        <OpenPorts forwards={forwards} />
        {settings && (
          <>
            <strong>{settings.context}</strong> · {settings.namespace || tr('kube.kubeHeader.all')}{' '}
            ·{mode}
            {age && ` · ${age}`}
            {warning && <em> · {warning}</em>}
          </>
        )}
        {display === 'terminal' && setup && (
          <>
            {setup.note && <span className="kube-status-note">{setup.note}</span>}
            <button disabled={setup.busy} onClick={setup.recheck}>
              {tr('kube.kubeHeader.checkAgain')}
            </button>
          </>
        )}
      </span>
    </div>
  );
}
