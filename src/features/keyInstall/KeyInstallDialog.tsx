import { Channel } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { AuthPromptCard, HostKeyCard } from '../../components/ConnectionCards';
import { Dialog } from '../../components/Dialog';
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
  const hops = (profile.jumpIds ?? []).map((id) => profiles.find((p) => p.id === id)?.name ?? id);
  return (
    <dl className="ssh-key-result">
      <dt>서버</dt>
      <dd>
        {profile.host}:{profile.port}
      </dd>
      {hops.length > 0 && (
        <>
          <dt>경유</dt>
          <dd>{hops.join(' → ')}</dd>
        </>
      )}
      <dt>계정</dt>
      <dd>{profile.username || '연결할 때 입력'}</dd>
      <dt>추가할 파일</dt>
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
      link: { ...noLink, id, profile, status: 'connecting', message: '서버에 연결하는 중…' },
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
    <Dialog
      title="SSH 키를 세션에 등록"
      description="저장된 SSH 세션의 서버에 이 키의 공개키 한 줄을 추가합니다."
      close={close}
    >
      <dl className="ssh-key-result">
        <dt>키 파일</dt>
        <dd>{keyPath}</dd>
        <dt>지문</dt>
        <dd>{info ? (info.fingerprint ?? '공개키를 읽을 수 없음') : '확인하는 중…'}</dd>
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
              세션
              <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
                <option value="">세션을 고르세요</option>
                {sessions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {info?.encrypted && (
              <label className="wide">
                개인키 Passphrase (시험 접속용, 선택)
                <input ref={passphrase} type="password" autoComplete="off" maxLength={16384} />
              </label>
            )}
          </div>
          {!sessions.length && <p>저장된 SSH 세션이 없습니다.</p>}
          {profile && <Target profile={profile} profiles={profiles} />}
          <p className="key-install-note">
            세션의 지금 인증으로 접속해 공개키 한 줄만 추가합니다. 다른 줄은 바꾸지 않고, 같은 키가
            이미 있으면 그대로 둡니다. 등록한 뒤에는 이 키만으로 시험 접속합니다.
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" onClick={close}>
              취소
            </button>
            <button type="submit" className="primary" disabled={!profile || !info?.fingerprint}>
              등록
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
              취소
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
