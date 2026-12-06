import { TunnelFlowFields } from './TunnelFlowFields';
import { richText, tr } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { call, errorText, type Profile } from '../../lib/ipc';
import type { TerminalSession } from '../terminal/session';
import { ServerPortsButton } from './ForwardPortDialog';
import type { TunnelStatus as Status } from './serverPorts';
import { TunnelCard } from './TunnelCard';
import { belongsTo, isActive, tunnelKinds, type TunnelConfig } from './tunnelConfig';
import './tunnels.css';

export function TunnelPanel({
  session,
  sessions,
  profiles,
  close,
}: {
  session?: TerminalSession;
  sessions: TerminalSession[];
  profiles: Profile[];
  close: () => void;
}) {
  const sshProfiles = profiles.filter((p) => p.protocol === 'ssh');
  const [configs, setConfigs] = useState<TunnelConfig[]>([]);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [draft, setDraft] = useState<TunnelConfig | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [connectionChoices, setConnectionChoices] = useState<Record<string, string>>({});
  const [, rerender] = useState(0);
  const focusTarget = useRef<HTMLHeadingElement>(null);
  const draftId = draft?.id;
  useEffect(() => {
    focusTarget.current?.focus();
  }, [draftId]);
  useEffect(() => {
    const unsubscribe = sessions.map((s) => s.subscribe(() => rerender((n) => n + 1)));
    return () => unsubscribe.forEach((fn) => fn());
  }, [sessions]);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    void call<TunnelConfig[]>('tunnel_configs')
      .then((v) => {
        if (alive) {
          setConfigs(v);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (alive) setError(errorText(e));
      });
    const poll = async () => {
      try {
        const next = await call<Status[]>('tunnel_list');
        if (alive) {
          setStatuses(next);
          setStatusError('');
        }
      } catch (e) {
        if (alive) setStatusError(errorText(e));
      }
      if (alive) timer = setTimeout(() => void poll(), 1000);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  async function perform(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function save(next: TunnelConfig[]) {
    await call('tunnel_save', { configs: next });
    setConfigs(next);
  }
  async function ensureStopped(config: TunnelConfig) {
    const latest = await call<Status[]>('tunnel_list');
    setStatuses(latest);
    if (latest.some((s) => belongsTo(s, config) && isActive(s)))
      throw tr('tunnels.tunnelPanel.firstStopTheCurrentlyRunning');
  }
  function newTunnel() {
    setError('');
    setNotice('');
    setDraft({
      id: crypto.randomUUID(),
      profileId:
        sshProfiles.find((p) => p.id === session?.profile.id)?.id ?? sshProfiles[0]?.id ?? '',
      name: tr('tunnels.tunnelPanel.newTunnel'),
      kind: 'local',
      port: 8080,
      host: '127.0.0.1',
      targetPort: 80,
      autoStart: false,
    });
  }
  // A pod tab's connection is a kubectl stream, not the SSH connection server ports go over.
  const ready = sessions.filter((s) => s.kind === 'ssh' && s.snapshot().status === 'connected');
  const editing = configs.some((c) => c.id === draft?.id);
  const draftRunning = draft && statuses.some((s) => belongsTo(s, draft) && isActive(s));
  return (
    <Dialog
      title={tr('tunnels.tunnelPanel.sshTunnel')}
      description={tr('tunnels.tunnelPanel.connectYourServersServicesFrom')}
      className="tunnel-dialog"
      close={() => {
        if (!busyRef.current) close();
      }}
    >
      {error && <p role="alert">{error}</p>}
      {statusError && (
        <p role="alert">{richText('tunnels.tunnelPanel.cannotCheckStatus', { statusError })}</p>
      )}
      <p className="tunnel-notice" role="status">
        {busy ? tr('tunnels.tunnelPanel.processing') : notice}
      </p>
      {!draft ? (
        <>
          <div className="tunnel-list-heading">
            <div>
              <h3 ref={focusTarget} tabIndex={-1}>
                {tr('tunnels.tunnelPanel.savedTunnels')}
                <span className="count">{configs.length}</span>
              </h3>
            </div>
            <div className="tunnel-list-actions">
              <ServerPortsButton sessions={ready} current={session} />
              <button
                className="primary"
                disabled={!loaded || busy || !sshProfiles.length}
                onClick={newTunnel}
              >
                <Icon name="plus" size={16} />
                {tr('tunnels.tunnelPanel.newTunnel')}
              </button>
            </div>
          </div>
          {!sshProfiles.length && (
            <p className="tunnel-hint">{tr('tunnels.tunnelPanel.firstSaveTheSshServer')}</p>
          )}
          {!loaded ? (
            <p className="muted">
              {error
                ? tr('tunnels.tunnelPanel.failedToLoadTheList')
                : tr('tunnels.tunnelPanel.loadingTunnelList')}
            </p>
          ) : !configs.length ? (
            <div className="tunnel-empty">
              <Icon name="tunnel" size={32} />
              <strong>{tr('tunnels.tunnelPanel.noSavedTunnelsAvailable')}</strong>
              <p>
                {tr('tunnels.tunnelPanel.tryConnectingToYourServers')}
                <br />
                {tr('tunnels.tunnelPanel.configureConnectionDirectionInThe')}
              </p>
            </div>
          ) : (
            <div className="tunnel-list" aria-label={tr('tunnels.tunnelPanel.savedTunnelList')}>
              {configs.map((c) => {
                const candidates = ready.filter((s) => s.profile.id === c.profileId);
                const chosen =
                  candidates.find((s) => s.connectionId === connectionChoices[c.id]) ??
                  (session && candidates.includes(session) ? session : candidates[0]);
                const edit = () => {
                  setDraft({ ...c });
                  setError('');
                  setNotice('');
                };
                return (
                  <TunnelCard
                    key={c.id}
                    config={c}
                    closePanel={close}
                    profileName={sshProfiles.find((p) => p.id === c.profileId)?.name}
                    instances={statuses.filter((s) => belongsTo(s, c))}
                    candidates={candidates}
                    chosen={chosen}
                    current={session}
                    statusError={statusError}
                    busy={busy}
                    deleting={deleting === c.id}
                    choose={(id) => setConnectionChoices({ ...connectionChoices, [c.id]: id })}
                    run={(live) =>
                      void perform(async () => {
                        if (live.length) {
                          for (const s of live) await call('tunnel_stop', { id: s.id });
                          setNotice(tr('tunnels.tunnelPanel.stopRequestSentTheListener'));
                        } else if (chosen) {
                          await call('tunnel_start', { id: chosen.connectionId, config: c });
                          setNotice(tr('tunnels.tunnelPanel.startedTunnel', { name: c.name }));
                        }
                        setStatuses(await call<Status[]>('tunnel_list'));
                      })
                    }
                    edit={edit}
                    setAutoStart={(autoStart) =>
                      void perform(async () => {
                        await save(configs.map((v) => (v.id === c.id ? { ...v, autoStart } : v)));
                        setNotice(
                          autoStart
                            ? tr('tunnels.tunnelPanel.willAutomaticallyStartOnThe')
                            : tr('tunnels.tunnelPanel.autoStartHasBeenDisabled'),
                        );
                      })
                    }
                    askDelete={() => setDeleting(c.id)}
                    cancelDelete={() => setDeleting(null)}
                    confirmDelete={() =>
                      void perform(async () => {
                        await ensureStopped(c);
                        await save(configs.filter((v) => v.id !== c.id));
                        setDeleting(null);
                        setNotice(tr('tunnels.tunnelPanel.deletedTunnelConfiguration'));
                      })
                    }
                  />
                );
              })}
            </div>
          )}
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void perform(async () => {
              await ensureStopped(draft);
              const next = {
                ...draft,
                name: draft.name.trim(),
                host: draft.kind === 'dynamic' ? '127.0.0.1' : draft.host.trim(),
                targetPort: draft.kind === 'dynamic' ? 80 : draft.targetPort,
              };
              if (!next.name) throw tr('tunnels.tunnelPanel.pleaseEnterATunnelName');
              if (!sshProfiles.some((p) => p.id === next.profileId))
                throw tr('tunnels.tunnelPanel.selectAnSshServerSession');
              await save(
                editing ? configs.map((c) => (c.id === next.id ? next : c)) : [...configs, next],
              );
              setDraft(null);
              setNotice(tr('tunnels.tunnelPanel.settingsSavedYouCanNow'));
            });
          }}
        >
          <h3 ref={focusTarget} tabIndex={-1}>
            {editing
              ? tr('tunnels.tunnelPanel.editTunnel')
              : tr('tunnels.tunnelPanel.createNewTunnel')}
          </h3>
          <fieldset className="tunnel-editor-fields" disabled={busy}>
            <fieldset className="tunnel-kind-picker">
              <legend>{tr('tunnels.tunnelPanel.1WhatConnectionDoYou')}</legend>
              <div className="tunnel-kind-options">
                {tunnelKinds.map((kind) => (
                  <label className="tunnel-kind" key={kind.id}>
                    <input
                      type="radio"
                      name="tunnel-kind"
                      value={kind.id}
                      checked={draft.kind === kind.id}
                      onChange={() => setDraft({ ...draft, kind: kind.id })}
                    />
                    <span>
                      <strong>{kind.name}</strong>
                      <small>{kind.code}</small>
                      <small>{kind.description}</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <TunnelFlowFields draft={draft} setDraft={setDraft} sshProfiles={sshProfiles} />
            <section className="tunnel-save-section">
              <h4>{tr('tunnels.tunnelPanel.nameToSaveInThe')}</h4>
              <div className="form-grid">
                <label>
                  {tr('common.name')}
                  <input
                    required
                    maxLength={100}
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={draft.autoStart}
                    onChange={(e) => setDraft({ ...draft, autoStart: e.target.checked })}
                  />
                  {tr('tunnels.tunnelPanel.automaticallyStartThisSessionOn')}
                </label>
              </div>
            </section>
          </fieldset>
          {draftRunning && (
            <p role="alert" className="error">
              {tr('tunnels.tunnelPanel.thisTunnelIsRunningGo')}
            </p>
          )}
          <div className="form-actions">
            <span className="muted">{tr('tunnels.tunnelPanel.youCanStartItFrom')}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setError('');
              }}
            >
              {tr('common.cancel')}
            </button>
            <button
              className="primary"
              disabled={busy || !!draftRunning || !!statusError || !draft.profileId}
            >
              {busy ? tr('tunnels.tunnelPanel.saving') : tr('tunnels.tunnelPanel.saveSettings')}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
