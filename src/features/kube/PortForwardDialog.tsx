import { useEffect, useState } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { call, errorText, type KubeSettings } from '../../lib/ipc';
import { tr } from '../../lib/i18n';
import { useLocalCluster } from './localCluster';
import {
  firstChoice,
  parsePort,
  startNote,
  targetLabel,
  type ForwardTarget,
  type PortForward,
  type PortsRead,
} from './portForwardModel';
import { stateNote } from './polling';
import { ForwardRow } from './OpenPorts';
import type { PortForwards } from './usePortForwards';
import './portForward.css';

const TYPED = 'typed';

/**
 * Asks which port and says where it will be reachable, then opens it only when the user says so.
 * The ports are read once, here: the snapshot does not have them.
 */
export function PortForwardDialog({
  target,
  connectionId,
  kube,
  forwards,
  close,
}: {
  target: ForwardTarget;
  connectionId: string;
  kube: KubeSettings;
  forwards: PortForwards;
  close: () => void;
}) {
  const local = useLocalCluster();
  const [read, setRead] = useState<PortsRead | null>(null);
  const [choice, setChoice] = useState<string>('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState<PortForward | null>(null);

  useEffect(() => {
    let alive = true;
    call<PortsRead>('kube_port_forward_ports', { id: connectionId, kube, target })
      .then((answer) => {
        if (!alive) return;
        setRead(answer);
        const only = answer.kind === 'ready' ? firstChoice(answer.ports) : null;
        setChoice(
          only ? String(only) : answer.kind === 'ready' && answer.ports.length ? '' : TYPED,
        );
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(errorText(e));
        setChoice(TYPED);
      });
    return () => {
      alive = false;
    };
  }, [connectionId, kube, target]);

  const port = choice === TYPED ? parsePort(typed) : parsePort(choice);
  const open = () => {
    if (!port || busy) return;
    setBusy(true);
    setError('');
    forwards
      .start(kube, target, port)
      .then((started) => {
        if (started.kind === 'open') setOpened(started.forward);
        else setError(startNote(started));
      })
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };

  const ports = read?.kind === 'ready' ? read.ports : [];
  const title = tr('kube.portForwardDialog.title', { target: targetLabel(target) });
  if (opened)
    return (
      <Dialog key="opened" title={title} size="small" close={close}>
        <p>{tr('kube.portForwardDialog.forwardedToThisPc')}</p>
        <ForwardRow forward={opened} stop={null} />
        <div className="form-actions">
          <button type="button" ref={defaultChoice} onClick={close}>
            {tr('common.close')}
          </button>
        </div>
      </Dialog>
    );
  return (
    <Dialog
      title={title}
      size="small"
      description={tr('kube.portForwardDialog.onlyToLocalhost', { namespace: target.namespace })}
      close={() => !busy && close()}
    >
      {read === null && !error && (
        <p className="muted">{tr('kube.portForwardDialog.readingPorts')}</p>
      )}
      {read?.kind === 'blocked' && (
        <p className="muted">
          {tr('kube.portForwardDialog.couldNotReadPorts', { reason: stateNote(read.state) })}
        </p>
      )}
      {read?.kind === 'ready' && ports.length === 0 && (
        <p className="muted">{tr('kube.portForwardDialog.noDeclaredPorts')}</p>
      )}
      <fieldset className="kube-forward-ports" disabled={busy}>
        <legend>{tr('common.port')}</legend>
        {ports.map((item) => (
          <label key={item.port} className="checkbox">
            <input
              type="radio"
              name="kube-forward-port"
              checked={choice === String(item.port)}
              onChange={() => setChoice(String(item.port))}
            />
            <code>{item.port}</code>
            {item.name && <span>{item.name}</span>}
            {item.note && <span className="muted">{item.note}</span>}
          </label>
        ))}
        <label className="checkbox kube-forward-typed">
          <input
            type="radio"
            name="kube-forward-port"
            checked={choice === TYPED}
            onChange={() => setChoice(TYPED)}
          />
          {tr('kube.portForwardDialog.enterManually')}
          <input
            type="text"
            inputMode="numeric"
            aria-label={tr('kube.portForwardDialog.portNumber')}
            value={typed}
            onFocus={() => setChoice(TYPED)}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              // Otherwise the same key press reaches the next window's focused button.
              event.preventDefault();
              open();
            }}
          />
        </label>
      </fieldset>
      <p className="kube-forward-warning">
        {local
          ? tr('kube.portForwardDialog.kubectlOnThisPc')
          : tr('kube.portForwardDialog.alsoOpensOnServer')}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" disabled={busy} onClick={close}>
          {tr('common.cancel')}
        </button>
        <button type="button" className="primary" disabled={!port || busy} onClick={open}>
          {tr(busy ? 'kube.portForwardDialog.starting' : 'kube.portForwardDialog.startForwarding')}
        </button>
      </div>
    </Dialog>
  );
}
