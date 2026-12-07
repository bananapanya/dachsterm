import { tr } from '../../lib/i18n';
import { VaultDialog } from './VaultDialog';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Dialog } from '../../components/Dialog';
import { AdvancedFields } from './AdvancedFields';
import { withAddress } from './address';
import { LoginKeyField } from './LoginKeyField';
import { AgentLoginField } from './AgentLoginField';
import { NetworkFields } from './NetworkFields';
import { ProtocolField } from './ProtocolField';
import { SerialFields } from './SerialFields';
import { switchProtocol } from './protocol';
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
    // Enter in the host field submits before the field reads what was typed into it.
    const target = withAddress(profile, profile.host);
    setProfile(target);
    try {
      const p = await call<Profile>('save_session', {
        profile: {
          ...target,
          name: target.name.trim() || target.host,
          tags: tags
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
        },
        secretAction,
        secret: secretAction === 'replace' ? value : null,
        ...proxySecretArgs(target, proxySecret.current),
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
              change={setProfile}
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
                  onChange={(e) => {
                    // Beside a saved password, a typed one replaces it unless the user says not to.
                    if (e.target.value && initial.hasSecret && secretAction === 'keep')
                      setSecretAction('replace');
                  }}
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
          <h3 className="wide session-form-heading">{tr('sessions.sessionForm.listing')}</h3>
          <label>
            {tr('common.name')}
            <input
              maxLength={200}
              placeholder={profile.host || tr('sessions.sessionForm.nameFromAddress')}
              value={profile.name}
              onChange={(e) => field('name', e.target.value)}
            />
          </label>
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
          <details
            ref={advanced}
            className="wide session-advanced"
            open={hasConnectionOverrides(initial)}
          >
            <summary>
              {tr('sessions.sessionForm.advancedOptions')}
              <small>{tr('sessions.sessionForm.groupTagEncodingConnectionSettings')}</small>
            </summary>
            <AdvancedFields
              profile={profile}
              profiles={profiles}
              field={field}
              tags={tags}
              setTags={setTags}
              proxySecret={proxySecret}
              hasSecret={initial.hasSecret}
              reveal={() => setRevealOpen(true)}
            />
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
