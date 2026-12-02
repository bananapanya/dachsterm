import { richText, tr } from '../../lib/i18n';
import { useCallback, useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { call, errorText } from '../../lib/ipc';
import type { TerminalSession } from '../terminal/session';
import {
  browserUrl,
  connectHost,
  linkTarget,
  openTemporaryTunnel,
  runningTemporary,
  visiblePorts,
  type ServerPort,
  type Target,
  type TunnelStatus,
} from './serverPorts';
import './tunnels.css';

/** Opens a server's port on this PC. A tunnel starts only after the user picks one here. */
export function ForwardPortDialog({
  session,
  link,
  sent,
  close,
}: {
  session: TerminalSession;
  link?: string;
  /** A port this server can reach, sent here to be opened. Like `link`, it waits for its button. */
  sent?: Target;
  close: () => void;
}) {
  const id = session.connectionId;
  const [ports, setPorts] = useState<ServerPort[] | null>(null);
  const [portError, setPortError] = useState('');
  const [running, setRunning] = useState<TunnelStatus[]>([]);
  const [showSystem, setShowSystem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    setPortError('');
    const [listed, statuses] = await Promise.all([
      call<ServerPort[]>('remote_ports', { id }).catch((e) => {
        setPortError(errorText(e));
        return null;
      }),
      call<TunnelStatus[]>('tunnel_list').catch(() => []),
    ]);
    setPorts(listed);
    setRunning(runningTemporary(statuses, id));
  }, [id]);
  useEffect(() => {
    // Asked once on opening and on request. A server is never polled for this.
    let alive = true;
    void Promise.resolve().then(() => {
      if (alive) void refresh();
    });
    return () => {
      alive = false;
    };
  }, [refresh]);
  const target = link ? linkTarget(link) : null;
  /** `page` is what the browser then shows: the server's link, or the port's root. Null: nothing. */
  async function open(next: Target, page: { url?: string } | null = {}) {
    setBusy(true);
    setError('');
    try {
      const port = await openTemporaryTunnel(id, session.profile.id, next);
      if (page) await call('url_open', { url: browserUrl(page.url, port) });
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function stop(tunnel: TunnelStatus) {
    try {
      await call('tunnel_stop', { id: tunnel.id });
      setRunning((list) => list.filter((t) => t.id !== tunnel.id));
    } catch (e) {
      setError(errorText(e));
    }
  }
  const listed = ports && visiblePorts(ports, showSystem);
  const sentOpen = running.some((t) => t.host === sent?.host && t.targetPort === sent.port);
  return (
    <Dialog
      title={tr('tunnels.forwardPortDialog.openServerPort')}
      description={
        sent
          ? tr('tunnels.forwardPortDialog.connectsReachablePort', { name: session.profile.name })
          : tr('tunnels.forwardPortDialog.connectsSPortTo127', { name: session.profile.name })
      }
      className="forward-port-dialog"
      close={close}
    >
      {error && <p role="alert">{error}</p>}
      {link && target && (
        <div className="forward-port-link">
          <code>{link}</code>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void open(target, { url: link })}
          >
            {tr('tunnels.forwardPortDialog.openTunnelAndOpenIn')}
          </button>
        </div>
      )}
      {sent && (
        <div className="forward-port-link">
          <code>
            {sent.host}:{sent.port}
          </code>
          <button
            className="primary"
            disabled={busy || sentOpen}
            onClick={() => void open(sent, null)}
          >
            {tr(
              sentOpen
                ? 'tunnels.forwardPortDialog.alreadyOpen'
                : 'tunnels.forwardPortDialog.openTunnel',
            )}
          </button>
        </div>
      )}
      {running.length > 0 && (
        <section aria-label={tr('tunnels.forwardPortDialog.runningTemporaryTunnel')}>
          <h3>{tr('tunnels.forwardPortDialog.running')}</h3>
          {running.map((tunnel) => (
            <div className="forward-port-row" key={tunnel.id}>
              <span>
                {richText('tunnels.forwardPortDialog.myPcServer', {
                  value1: <code>127.0.0.1:{tunnel.port}</code>,
                  value2: (
                    <code>
                      {tunnel.host}:{tunnel.targetPort}
                    </code>
                  ),
                })}
              </span>
              <button
                onClick={() =>
                  void call('url_open', { url: browserUrl(undefined, tunnel.port) }).catch((e) =>
                    setError(errorText(e)),
                  )
                }
              >
                {tr('tunnels.forwardPortDialog.openInBrowser')}
              </button>
              <button onClick={() => void stop(tunnel)}>{tr('common.stop')}</button>
            </div>
          ))}
        </section>
      )}
      <section aria-label={tr('tunnels.forwardPortDialog.portWaitingOnServer')}>
        <div className="forward-port-heading">
          <h3>{tr('tunnels.forwardPortDialog.portWaitingOnServer')}</h3>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={showSystem}
              onChange={(e) => setShowSystem(e.target.checked)}
            />
            {tr('tunnels.forwardPortDialog.showPortsLessThan1024')}
          </label>
          <button disabled={busy} onClick={() => void refresh()}>
            {tr('common.refresh')}
          </button>
        </div>
        {portError && <p role="alert">{portError}</p>}
        {!portError && !listed && (
          <p className="muted">{tr('tunnels.forwardPortDialog.readingPortList')}</p>
        )}
        {listed?.length === 0 && (
          <p className="dialog-empty">{tr('tunnels.forwardPortDialog.noPortsToDisplay')}</p>
        )}
        {listed?.map((port) => (
          <div className="forward-port-row" key={`${port.host}:${port.port}`}>
            <span>
              <code>
                {port.host}:{port.port}
              </code>
            </span>
            <button
              disabled={busy}
              aria-label={tr('tunnels.forwardPortDialog.openPort', { port: port.port })}
              onClick={() => void open({ host: connectHost(port.host), port: port.port })}
            >
              {tr('common.open')}
            </button>
          </div>
        ))}
      </section>
    </Dialog>
  );
}

/** The tunnel panel's way in. It uses the current tab, or the first connected server. */
export function ServerPortsButton({
  sessions,
  current,
}: {
  sessions: TerminalSession[];
  current?: TerminalSession;
}) {
  const [open, setOpen] = useState(false);
  const session = sessions.find((s) => s === current) ?? sessions[0];
  return (
    <>
      <button
        disabled={!session}
        title={session ? undefined : tr('tunnels.forwardPortDialog.connectToSshServerFirst')}
        onClick={() => setOpen(true)}
      >
        {tr('tunnels.forwardPortDialog.viewServerPort')}
      </button>
      {open && session && <ForwardPortDialog session={session} close={() => setOpen(false)} />}
    </>
  );
}
