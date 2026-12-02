import { Channel } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { AuthPromptCard, HostKeyCard } from '../../components/ConnectionCards';
import { Dialog } from '../../components/Dialog';
import { tr, useTranslation } from '../../lib/i18n';
import { call, errorText, type Profile } from '../../lib/ipc';
import { applyLinkEvent, noLink, type LinkEvent, type LinkState } from '../../lib/loginLink';
import { KeyInstallResult } from './KeyInstallResult';
import { sshSessions, type KeyInstallReport } from './keyInstall';
import './keyInstall.css';

/** What `ssh_key_info` returns. Never the secret part. */
type KeyInfo = { fingerprint: string | null; algorithm: string; encrypted: boolean };

type Stage =
  | { kind: 'confirm' }
  | { kind: 'running'; link: LinkState }
  | { kind: 'done'; report: KeyInstallReport; profileId: string };

function Target({ profile, profiles }: { profile: Profile; profiles: Profile[] }) {
  const t = useTranslation();
  const hops = (profile.jumpIds ?? []).map((id) => profiles.find((p) => p.id === id)?.name ?? id);
  return (
    <dl className="ssh-key-result">
      <dt>{t('keyInstall.server')}</dt>
      <dd>
        {profile.host}:{profile.port}
      </dd>
      {hops.length > 0 && (
        <>
          <dt>{t('keyInstall.via')}</dt>
          <dd>{hops.join(' → ')}</dd>
        </>
      )}
      <dt>{t('keyInstall.account')}</dt>
      <dd>{profile.username || t('keyInstall.askOnConnect')}</dd>
      <dt>{t('keyInstall.file')}</dt>
      <dd>~/.ssh/authorized_keys</dd>
    </dl>
  );
}

/**
 * Adds a key's public line to a saved SSH session's server after the user saw the server, account
 * and key fingerprint here, then logs in with the key alone (IX.7). Nothing runs before `등록`.
 * The Passphrase opens the key for that trial login and is kept only until this closes, in case
 * the user then chooses to save it with the session.
 */
export default function KeyInstallDialog({
  keyPath,
  profileId,
  profiles,
  saved,
  close,
}: {
  keyPath: string;
  profileId?: string;
  profiles: Profile[];
  /** After the session's login was switched to the key, so the list reads it again. */
  saved: () => Promise<void>;
  close: () => void;
}) {
  const t = useTranslation();
  const sessions = sshSessions(profiles);
  const [chosen, setChosen] = useState(profileId ?? '');
  const [info, setInfo] = useState<KeyInfo | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'confirm' });
  const [error, setError] = useState('');
  const passphrase = useRef<HTMLInputElement>(null);
  const kept = useRef('');
  const running = useRef<string | null>(null);
  useEffect(() => {
    let current = true;
    call<KeyInfo>('ssh_key_info', { path: keyPath }).then(
      (found) => current && setInfo(found),
      (e: unknown) => current && setError(errorText(e)),
    );
    return () => {
      current = false;
    };
  }, [keyPath]);
  // Closing mid-run cancels it, and the kept Passphrase goes with the dialog.
  useEffect(
    () => () => {
      kept.current = '';
      if (running.current) void call('disconnect', { id: running.current }).catch(() => {});
    },
    [],
  );
  const profile = sessions.find((p) => p.id === chosen);

  async function install() {
    if (!profile) return;
    const id = crypto.randomUUID();
    const secret = passphrase.current?.value ?? '';
    if (passphrase.current) passphrase.current.value = '';
    const channel = new Channel<LinkEvent>();
    channel.onmessage = (event) =>
      setStage((now) =>
        now.kind === 'running' && now.link.id === id
          ? { kind: 'running', link: applyLinkEvent(now.link, event) }
          : now,
      );
    running.current = id;
    setError('');
    setStage({
      kind: 'running',
      link: {
        ...noLink,
        id,
        profile,
        status: 'connecting',
        message: tr('chat.chatSession.connectingToServer'),
      },
    });
    try {
      const report = await call<KeyInstallReport>('ssh_key_install', {
        id,
        profileId: profile.id,
        keyPath,
        passphrase: secret || null,
        onEvent: channel,
      });
      kept.current = secret;
      setStage({ kind: 'done', report, profileId: profile.id });
    } catch (e) {
      setError(errorText(e));
      setStage({ kind: 'confirm' });
    } finally {
      running.current = null;
    }
  }
  const cancel = () => {
    if (running.current) void call('disconnect', { id: running.current }).catch(() => {});
  };

  return (
    <Dialog title={t('keyInstall.title')} description={t('keyInstall.description')} close={close}>
      <dl className="ssh-key-result">
        <dt>{t('keyInstall.keyFile')}</dt>
        <dd>{keyPath}</dd>
        <dt>{t('components.sshKeyDialog.fingerprint')}</dt>
        <dd>
          {info ? (info.fingerprint ?? t('keyInstall.noPublicKey')) : t('keyInstall.checking')}
        </dd>
      </dl>
      {stage.kind === 'confirm' && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void install();
          }}
        >
          <div className="form-grid">
            <label className="wide">
              {t('keyInstall.session')}
              <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
                <option value="">{t('keyInstall.chooseSession')}</option>
                {sessions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {info?.encrypted && (
              <label className="wide">
                {t('keyInstall.passphrase')}
                <input ref={passphrase} type="password" autoComplete="off" maxLength={16384} />
              </label>
            )}
          </div>
          {!sessions.length && <p>{t('keyInstall.noSessions')}</p>}
          {profile && <Target profile={profile} profiles={profiles} />}
          <p className="key-install-note">{t('keyInstall.note')}</p>
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" onClick={close}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="primary" disabled={!profile || !info?.fingerprint}>
              {t('keyInstall.add')}
            </button>
          </div>
        </form>
      )}
      {stage.kind === 'running' && (
        <>
          <p role="status">{stage.link.message}</p>
          {/* Not directly in the dialog body, whose last form's buttons become its footer. */}
          <div>
            {stage.link.hostKey && (
              <HostKeyCard
                request={stage.link.hostKey}
                answer={(accept) =>
                  void call('trust_host', {
                    id: stage.link.id,
                    accept,
                    challenge: stage.link.hostKey?.challenge,
                  }).catch((e: unknown) => setError(errorText(e)))
                }
              />
            )}
            {stage.link.authPrompt && (
              <AuthPromptCard
                key={stage.link.authPrompt.challenge}
                host={profile?.host ?? ''}
                prompt={stage.link.authPrompt}
                reply={(responses) =>
                  call('auth_reply', {
                    id: stage.link.id,
                    challenge: stage.link.authPrompt?.challenge,
                    responses,
                  })
                }
                cancel={cancel}
              />
            )}
          </div>
          <div className="form-actions">
            <button type="button" onClick={cancel}>
              {t('common.cancel')}
            </button>
          </div>
        </>
      )}
      {stage.kind === 'done' && (
        <KeyInstallResult
          report={stage.report}
          profile={profiles.find((p) => p.id === stage.profileId)}
          keyPath={keyPath}
          passphrase={() => kept.current}
          saved={saved}
          close={close}
        />
      )}
    </Dialog>
  );
}
