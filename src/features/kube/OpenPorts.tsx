import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { call, errorText } from '../../lib/ipc';
import { tr } from '../../lib/i18n';
import { localAddress, localUrl, targetLabel, type PortForward } from './portForwardModel';
import type { PortForwards } from './usePortForwards';
import './portForward.css';

/** One open forward: where it is here, and what can be done with it. */
export function ForwardRow({
  forward,
  stop,
}: {
  forward: PortForward;
  /** `null` where closing is offered elsewhere. */
  stop: (() => void) | null;
}) {
  const [note, setNote] = useState('');
  const address = localAddress(forward);
  const label = targetLabel(forward.target, forward.port);
  return (
    <div className="kube-forward-row">
      <span>
        <code>{address}</code> → {forward.target.namespace}/{label}
        {note && <span className="muted"> · {note}</span>}
      </span>
      <button
        type="button"
        aria-label={tr('kube.openPorts.copyAddressOf', { label })}
        onClick={() =>
          call('clipboard_write_text', { text: address }).then(
            () => setNote(tr('kube.openPorts.copied')),
            (e: unknown) => setNote(errorText(e)),
          )
        }
      >
        {tr('kube.openPorts.copyAddress')}
      </button>
      <button
        type="button"
        aria-label={tr('kube.openPorts.openInBrowserOf', { label })}
        onClick={() =>
          call('url_open', { url: localUrl(forward) }).catch((e: unknown) => setNote(errorText(e)))
        }
      >
        {tr('kube.openPorts.openInBrowser')}
      </button>
      {stop && (
        <button type="button" aria-label={tr('kube.openPorts.closeOf', { label })} onClick={stop}>
          {tr('common.close')}
        </button>
      )}
    </div>
  );
}

/** In the workspace header, only while a port is open or one has just closed on its own. */
export function OpenPorts({ forwards }: { forwards: PortForwards }) {
  const [listing, setListing] = useState(false);
  const { open, ended, dismiss, stop } = forwards;
  return (
    <>
      {ended && (
        <span className="kube-forward-ended" role="status">
          <em className="kube-status-note">{ended}</em>
          <button
            type="button"
            aria-label={tr('kube.openPorts.dismissForwardingNotice')}
            onClick={dismiss}
          >
            ×
          </button>
        </span>
      )}
      {open.length > 0 && (
        <button type="button" onClick={() => setListing(true)}>
          {tr('kube.openPorts.portForwardingCount', { count: open.length })}
        </button>
      )}
      {listing && (
        <Dialog
          title={tr('kube.openPorts.portForwarding')}
          description={tr('kube.openPorts.forwardedKubernetesPorts')}
          close={() => setListing(false)}
        >
          {open.length === 0 && (
            <p className="dialog-empty">{tr('kube.openPorts.noForwardedPorts')}</p>
          )}
          {open.map((forward) => (
            <ForwardRow key={forward.id} forward={forward} stop={() => stop(forward.id)} />
          ))}
        </Dialog>
      )}
    </>
  );
}
