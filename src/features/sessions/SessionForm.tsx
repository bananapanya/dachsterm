import { tr } from '../../lib/i18n';
import { VaultDialog } from './VaultDialog';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { JumpEditor } from './JumpEditor';
import { TmuxField } from './TmuxField';
import { OpenAsField } from './OpenAsField';
import { WorkspaceField } from './WorkspaceField';
import { AgentForwardField } from './AgentForwardField';
import { X11Field } from './X11Field';
import { LoginKeyField } from './LoginKeyField';
import { AgentLoginField } from './AgentLoginField';
import { NetworkFields } from './NetworkFields';
import { ProtocolField } from './ProtocolField';
import { SerialFields } from './SerialFields';
import { switchProtocol } from './protocol';
import { ProxyField } from './ProxyField';
import { proxySecretArgs, type ProxySecret } from './proxy';
import { groupPath, hasConnectionOverrides, sessionDestination } from './model';
import type { SessionTemplate } from './SessionManager';
import { call, errorText, type Group, type Profile } from '../../lib/ipc';
import './sessionForm.css';
export function SessionForm({
  initial,
  groups,
  profiles,
  close,
  saved,
}: {
  initial: Profile;
  groups: Group[];
  profiles: Profile[];
  close: () => void;
  saved: (profile: Profile, connect: boolean, secret: string | null) => void;
}) {
  const [revealOpen, setRevealOpen] = useState(false);
  const formId = useId();
  const [profile, setProfile] = useState(initial);
  const [tags, setTags] = useState((initial.tags ?? []).join(', '));
  const [templates, setTemplates] = useState<SessionTemplate[]>([]);
  useEffect(() => {
    call<SessionTemplate[]>('session_templates')
      .then(setTemplates)
      .catch(() => {});
  }, []);
  const [secretAction, setSecretAction] = useState('keep');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const errorBanner = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorBanner.current?.focus();
  }, [error]);
  const secret = useRef<HTMLInputElement>(null);
  const proxySecret = useRef<ProxySecret>({ action: 'keep', value: '' });
  const advanced = useRef<HTMLDetailsElement>(null);
  const field = <K extends keyof Profile>(key: K, value: Profile[K]) =>
    setProfile((p) => ({ ...p, [key]: value }));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const connect =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'connect';
    const value: string | null = secret.current?.value || null;
    if (secret.current) secret.current.value = '';
    try {
      const p = await call<Profile>('save_session', {
        profile: {
          ...profile,
          tags: tags
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
        },
        secretAction,
        secret: secretAction === 'replace' ? value : null,
        ...proxySecretArgs(profile, proxySecret.current),
      });
      saved(p, connect, value);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      className="session-editor"
      title={
        initial.id
          ? tr('sessions.sessionForm.sessionEdit')
          : tr('sessions.sessionForm.newConnection')
      }
      description={
        initial.id
          ? sessionDestination(initial)
          : profile.protocol === 'serial'
            ? tr('sessions.sessionForm.chooseDeviceAndLineSettings')
            : tr('sessions.sessionForm.enterServerAddressAndAccount')
      }
      close={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <button type="button" disabled={busy} onClick={close}>
            {tr('common.cancel')}
          </button>
          <button disabled={busy} type="submit" form={formId} value="save">
            {tr('common.save')}
          </button>
          <button className="primary" disabled={busy} type="submit" form={formId} value="connect">
            {tr('sessions.sessionForm.saveAndConnect')}
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => void submit(event)}
        // 접힌 칸은 포커스할 수 없어 브라우저가 아무 안내 없이 제출을 막는다.
        // 포커스 전에 열려야 하므로 상태가 아니라 DOM을 바로 바꾼다.
        onInvalidCapture={(event) => {
          if (advanced.current?.contains(event.target as Node)) advanced.current.open = true;
        }}
      >
        <div className="form-grid session-basics">
          {templates.length > 0 && (
            <label className="wide">
              {tr('sessions.sessionForm.commonSettingsTemplate')}
              <select
                value=""
                onChange={(e) => {
                  const t = templates.find((t) => t.id === e.target.value);
                  if (!t) return;
                  const patch = Object.fromEntries(
                    Object.entries(t.options).filter(([, v]) => v !== null),
                  );
                  const next: Profile = {
                    ...profile,
                    ...patch,
                    groupId:
                      t.options.groupId === undefined || t.options.groupId === null
                        ? profile.groupId
                        : t.options.groupId || null,
                  };
                  setProfile(next);
                  if (t.options.tags) setTags(t.options.tags.join(', '));
                  if (advanced.current && hasConnectionOverrides(next))
                    advanced.current.open = true;
                }}
              >
                <option value="">
                  {tr('sessions.sessionForm.templateSelectionPasswordIsNot')}
                </option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {tr('common.name')}
            <input
              ref={defaultChoice}
              required
              maxLength={200}
              value={profile.name}
              onChange={(e) => field('name', e.target.value)}
            />
          </label>
          <ProtocolField
            value={profile.protocol}
            change={(protocol) => {
              setProfile((p) => switchProtocol(p, protocol));
              // Telnet and serial keep no password, and a saved one cannot follow a new protocol.
              if (protocol === 'telnet' || protocol === 'serial') setSecretAction('forget');
            }}
          />
          {profile.protocol === 'serial' ? (
            <SerialFields profile={profile} change={setProfile} />
          ) : (
            <NetworkFields
              profile={profile}
              field={field}
              secretChanged={(forget) => {
                if (secret.current) secret.current.value = '';
                if (forget) setSecretAction('forget');
              }}
            />
          )}
          {profile.auth === 'key' && <LoginKeyField profile={profile} field={field} />}
          {profile.protocol === 'ssh' && ['agent', 'interactive'].includes(profile.auth) && (
            <AgentLoginField profile={profile} field={field} />
          )}
          {['key', 'password'].includes(profile.auth) && (
            <>
              <label>
                {profile.auth === 'key'
                  ? tr('sessions.sessionForm.passphraseLeaveBlankForUnencrypted')
                  : tr('ssh.password')}
                <input
                  ref={secret}
                  type="password"
                  autoComplete="off"
                  maxLength={16384}
                  placeholder={
                    initial.hasSecret
                      ? tr('sessions.sessionForm.savedToOsRepositoryCan')
                      : tr('sessions.sessionForm.useOnlyForThisConnection')
                  }
                />
              </label>
              <label>
                {tr('sessions.sessionForm.saveAuthenticationInfo')}
                <select
                  aria-label={tr('sessions.sessionForm.saveAuthenticationInfo')}
                  value={secretAction}
                  onChange={(e) => setSecretAction(e.target.value)}
                >
                  <option value="keep">
                    {initial.hasSecret
                      ? tr('sessions.sessionForm.keepExistingSavedInformation')
                      : tr('sessions.sessionForm.doNotSave')}
                  </option>
                  <option value="replace">
                    {tr('sessions.sessionForm.encryptAndStoreTheEntered')}
                  </option>
                  <option value="forget">
                    {tr('sessions.sessionForm.deleteSavedAuthenticationDetailsUse')}
                  </option>
                </select>
              </label>
            </>
          )}
          {profile.protocol === 'ssh' && (
            <>
              <h3 className="wide session-form-heading">
                {tr('sessions.sessionForm.tabBehavior')}
              </h3>
              <WorkspaceField profile={profile} field={field} />
              <OpenAsField profile={profile} field={field} />
            </>
          )}
          <details
            ref={advanced}
            className="wide session-advanced"
            open={hasConnectionOverrides(initial)}
          >
            <summary>
              {tr('sessions.sessionForm.advancedOptions')}
              <small>{tr('sessions.sessionForm.groupTagEncodingConnectionSettings')}</small>
            </summary>
            <div className="form-grid">
              <label>
                {tr('sessions.sessionForm.group')}
                <select
                  aria-label={tr('sessions.sessionForm.group')}
                  value={profile.groupId ?? ''}
                  onChange={(e) => field('groupId', e.target.value || null)}
                >
                  <option value="">{tr('sessions.sessionForm.noGroup')}</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {groupPath(g.id, groups)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {tr('sessions.sessionForm.sortOrder')}
                <input
                  type="number"
                  value={profile.sortOrder ?? 0}
                  onChange={(e) => field('sortOrder', Number(e.target.value))}
                />
              </label>
              <label className="wide">
                {tr('sessions.sessionForm.tagCommaSeparated')}
                <input value={tags} onChange={(e) => setTags(e.target.value)} />
              </label>
              <label className="checkbox wide">
                <input
                  type="checkbox"
                  checked={profile.favorite}
                  onChange={(e) => field('favorite', e.target.checked)}
                />
                {tr('tree.favorites')}
              </label>
              <label>
                {tr('sessions.sessionForm.connectionTimeoutSeconds')}
                <input
                  type="number"
                  required
                  min={5}
                  max={120}
                  value={profile.timeout}
                  onChange={(e) => field('timeout', Number(e.target.value))}
                />
              </label>
              <label>
                {tr('sessions.sessionForm.keepaliveSeconds')}
                <input
                  type="number"
                  required
                  min={5}
                  max={300}
                  value={profile.keepalive}
                  onChange={(e) => field('keepalive', Number(e.target.value))}
                />
              </label>
              <label className="wide">
                {profile.protocol === 'ftp' || profile.protocol === 'ftps'
                  ? tr('sessions.sessionForm.ftpFilenameAndCommandEncoding')
                  : tr('sessions.sessionForm.terminalEncoding')}
                <select
                  value={profile.encoding ?? 'utf-8'}
                  onChange={(e) => field('encoding', e.target.value)}
                >
                  <option value="utf-8">{tr('sessions.sessionForm.utf8Default')}</option>
                  <option value="euc-kr">{tr('sessions.sessionForm.cp949EucKrKorean')}</option>
                  <option value="shift_jis">{tr('sessions.sessionForm.shiftJisJapanese')}</option>
                  <option value="gbk">{tr('sessions.sessionForm.gbkSimplifiedChinese')}</option>
                  <option value="big5">{tr('sessions.sessionForm.big5TraditionalChinese')}</option>
                  <option value="windows-1252">
                    {tr('sessions.sessionForm.windows1252WesternEurope')}
                  </option>
                </select>
                <small>{tr('sessions.sessionForm.matchTheServerLocaleApplies')}</small>
              </label>
              {profile.protocol === 'ftps' && (
                <label className="wide">
                  {tr('sessions.sessionForm.addCaCertificatePathOptional')}
                  <input
                    value={profile.tlsCaPath ?? ''}
                    onChange={(e) => field('tlsCaPath', e.target.value)}
                    placeholder={tr('sessions.sessionForm.defaultOsCertificateVerification')}
                  />
                  <small>{tr('sessions.sessionForm.validatesCertificateAndServerName')}</small>
                </label>
              )}
              {profile.protocol === 'ssh' && <TmuxField profile={profile} field={field} />}
              {profile.protocol === 'ssh' && <AgentForwardField profile={profile} field={field} />}
              {profile.protocol === 'ssh' && <X11Field profile={profile} field={field} />}
              {profile.protocol === 'ssh' && (
                <ProxyField profile={profile} field={field} passwordRef={proxySecret} />
              )}
              {profile.protocol === 'ssh' && (
                <JumpEditor
                  profile={profile}
                  profiles={profiles}
                  change={(ids) => field('jumpIds', ids)}
                />
              )}
              <div className="wide session-vault">
                <p className="field-help">{tr('sessions.sessionForm.passwordsAreStoredInA')}</p>
                {initial.hasSecret && (
                  <button type="button" onClick={() => setRevealOpen(true)}>
                    {tr('sessions.sessionForm.viewSavedPassword')}
                  </button>
                )}
              </div>
            </div>
          </details>
        </div>
        {error && (
          <p role="alert" ref={errorBanner} tabIndex={-1}>
            {error}
          </p>
        )}
      </form>
      {revealOpen && <VaultDialog close={() => setRevealOpen(false)} revealProfile={initial} />}
    </Dialog>
  );
}
