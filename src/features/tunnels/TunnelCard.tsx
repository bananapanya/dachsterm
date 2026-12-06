import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import { ContextMenu, anchorBelow, isMenuKey, type MenuPoint } from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import { apiRequestItems } from '../../components/apiRequestMenu';
import { useHandoff } from '../../lib/handoff';
import type { TerminalSession } from '../terminal/session';
import type { TunnelStatus as Status } from './serverPorts';
import { isActive, tunnelKinds, tunnelRequest, type TunnelConfig } from './tunnelConfig';

/**
 * One saved tunnel: what it connects and its state, one start or stop button, and the rest
 * (edit, automatic start, delete) in its menu, from the ⋯ button or a right click.
 */
export function TunnelCard({
  config: c,
  profileName,
  instances,
  candidates,
  chosen,
  current,
  statusError,
  busy,
  deleting,
  choose,
  run,
  edit,
  setAutoStart,
  askDelete,
  cancelDelete,
  confirmDelete,
  closePanel,
}: {
  config: TunnelConfig;
  profileName?: string;
  /** Running or failed instances of this tunnel, on any connection. */
  instances: Status[];
  /** Connected sessions of the tunnel's server, which could start it. */
  candidates: TerminalSession[];
  chosen?: TerminalSession;
  current?: TerminalSession;
  statusError: string;
  busy: boolean;
  deleting: boolean;
  choose: (connectionId: string) => void;
  /** Starts the tunnel on the chosen connection, or stops every running instance. */
  run: (live: Status[]) => void;
  edit: () => void;
  setAutoStart: (on: boolean) => void;
  askDelete: () => void;
  cancelDelete: () => void;
  confirmDelete: () => void;
  closePanel: () => void;
}) {
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const live = instances.filter(isActive);
  const handoff = useHandoff();
  const request = tunnelRequest(c, instances);
  const failed = instances.find((s) => s.status === 'error');
  const blocked = busy || !!statusError;
  const state = statusError
    ? tr('tunnels.tunnelCard.unreachable')
    : live.some((s) => s.status === 'starting')
      ? tr('tunnels.tunnelCard.starting')
      : live.length
        ? tr('tunnels.tunnelCard.running')
        : failed
          ? tr('tunnels.tunnelCard.startFailed')
          : tr('tunnels.tunnelCard.stopped');
  const label = tr('tunnels.tunnelCard.workspace', { name: c.name });
  return (
    <article
      className="tunnel-card"
      aria-label={c.name}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <div className="tunnel-card-main">
        <div className="tunnel-card-title">
          <strong>{c.name}</strong>
          <span
            className="tunnel-state"
            data-state={
              statusError ? 'unknown' : live.length ? 'running' : failed ? 'error' : 'stopped'
            }
          >
            {state}
            {live.length > 1 ? tr('tunnels.tunnelCard.connections', { value1: live.length }) : ''}
          </span>
          {c.autoStart && <span className="tunnel-tag">{tr('tunnels.tunnelCard.autoStart')}</span>}
        </div>
        <p className="tunnel-route">
          {c.kind === 'remote' ? tr('tunnels.tunnelCard.sshServer') : tr('tunnels.tunnelCard.myPc')}{' '}
          <code>127.0.0.1:{live[0]?.port || c.port || tr('tunnels.tunnelCard.auto')}</code>
          <span aria-hidden="true"> → </span>
          {c.kind === 'dynamic' ? (
            tr('tunnels.tunnelCard.sshServerDestinationSpecifiedIn')
          ) : (
            <>
              {c.kind === 'remote'
                ? tr('tunnels.tunnelCard.myPcSide')
                : tr('tunnels.tunnelCard.serverSide')}{' '}
              <code>
                {c.host}:{c.targetPort}
              </code>
            </>
          )}
        </p>
        <small>
          {tunnelKinds.find((k) => k.id === c.kind)?.name} · SSH:{' '}
          {profileName ?? tr('tunnels.tunnelCard.deletedSession')}
        </small>
        {!live.length && !candidates.length && (
          <small>
            {richText('tunnels.tunnelCard.connectToFirstToStart', {
              value1: profileName ?? tr('tunnels.tunnelCard.sshSession'),
            })}
          </small>
        )}
        {!live.length && failed && <small className="error">{failed.message}</small>}
        {candidates.length > 1 && !live.length && (
          <label className="tunnel-connection">
            {tr('tunnels.tunnelCard.executeSshConnection')}
            <select value={chosen?.connectionId ?? ''} onChange={(e) => choose(e.target.value)}>
              {candidates.map((s, i) => (
                <option key={s.connectionId} value={s.connectionId}>
                  {richText('tunnels.tunnelCard.connected', {
                    name: s.profile.name,
                    value2: i + 1,
                    value3: s === current ? tr('tunnels.tunnelCard.currentTab') : '',
                  })}
                </option>
              ))}
            </select>
          </label>
        )}
        {live.length > 1 && (
          <small>
            {richText('tunnels.tunnelCard.stoppingWillCloseAllCurrently', { value1: live.length })}
          </small>
        )}
      </div>
      <div className="tunnel-card-controls">
        <button
          className={live.length ? '' : 'primary'}
          disabled={blocked || (!live.length && !chosen)}
          onClick={() => run(live)}
        >
          {live.length ? tr('common.stop') : tr('common.start')}
        </button>
        <button
          className="tunnel-more"
          aria-label={label}
          aria-haspopup="menu"
          title={tr('tunnels.tunnelCard.editAutoStartDelete')}
          onClick={(e) => setMenu(anchorBelow(e.currentTarget))}
          onKeyDown={(e) => {
            if (!isMenuKey(e)) return;
            e.preventDefault();
            setMenu(anchorBelow(e.currentTarget));
          }}
        >
          <Icon name="more" size={16} />
        </button>
      </div>
      {deleting && (
        <div className="tunnel-delete">
          <span>{richText('tunnels.tunnelCard.deleteConfiguration', { name: c.name })}</span>
          <div className="tunnel-row-actions">
            <button disabled={busy} onClick={cancelDelete}>
              {tr('common.cancel')}
            </button>
            <button
              className="danger-action"
              disabled={blocked || !!live.length}
              onClick={confirmDelete}
            >
              {tr('tunnels.tunnelCard.confirmDeletion')}
            </button>
          </div>
        </div>
      )}
      {menu && (
        <ContextMenu
          at={menu}
          label={label}
          close={() => setMenu(null)}
          items={[
            ...(request && !busy
              ? apiRequestItems(handoff, request.url, request.profileId, { close: closePanel })
              : []),
            { label: tr('tree.edit'), disabled: blocked || !!live.length, run: edit },
            {
              label: c.autoStart
                ? tr('tunnels.tunnelCard.disableAutoStartOnConnection')
                : tr('tunnels.tunnelCard.enableAutoStartOnConnection'),
              disabled: blocked,
              run: () => setAutoStart(!c.autoStart),
            },
            {
              label: tr('tree.delete'),
              separated: true,
              danger: true,
              disabled: blocked || !!live.length,
              run: askDelete,
            },
          ]}
        />
      )}
    </article>
  );
}
