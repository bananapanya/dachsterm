import type { MutableRefObject } from 'react';
import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';
import { AgentForwardField } from './AgentForwardField';
import { JumpEditor } from './JumpEditor';
import { OpenAsField } from './OpenAsField';
import { ProxyField } from './ProxyField';
import type { ProxySecret } from './proxy';
import { TmuxField } from './TmuxField';
import { WorkspaceField } from './WorkspaceField';
import { X11Field } from './X11Field';

/** What most connections leave alone, in the order people look for it: how, where, and as what. */
export function AdvancedFields({
  profile,
  profiles,
  field,
  tags,
  setTags,
  proxySecret,
  hasSecret,
  reveal,
}: {
  profile: Profile;
  profiles: Profile[];
  field: <K extends keyof Profile>(key: K, value: Profile[K]) => void;
  tags: string;
  setTags: (tags: string) => void;
  proxySecret: MutableRefObject<ProxySecret>;
  /** The saved connection has a stored password to show. */
  hasSecret: boolean;
  reveal: () => void;
}) {
  const ssh = profile.protocol === 'ssh';
  return (
    <div className="form-grid">
      <h3 className="wide">{tr('sessions.sessionForm.connection')}</h3>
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
      {ssh && (
        <>
          <ProxyField profile={profile} field={field} passwordRef={proxySecret} />
          <JumpEditor
            profile={profile}
            profiles={profiles}
            change={(ids) => field('jumpIds', ids)}
          />
          <h3 className="wide session-form-heading">{tr('sessions.sessionForm.tabBehavior')}</h3>
          <WorkspaceField profile={profile} field={field} />
          <OpenAsField profile={profile} field={field} />
          <TmuxField profile={profile} field={field} />
          <h3 className="wide session-form-heading">{tr('sessions.sessionForm.forwarding')}</h3>
          <AgentForwardField profile={profile} field={field} />
          <X11Field profile={profile} field={field} />
        </>
      )}
      <h3 className="wide session-form-heading">{tr('sessions.sessionForm.listing')}</h3>
      <label>
        {tr('sessions.sessionForm.tagCommaSeparated')}
        <input value={tags} onChange={(e) => setTags(e.target.value)} />
      </label>
      <label>
        {tr('sessions.sessionForm.sortOrder')}
        <input
          type="number"
          value={profile.sortOrder ?? 0}
          onChange={(e) => field('sortOrder', Number(e.target.value))}
        />
      </label>
      <label className="checkbox wide">
        <input
          type="checkbox"
          checked={profile.favorite}
          onChange={(e) => field('favorite', e.target.checked)}
        />
        {tr('tree.favorites')}
      </label>
      <div className="wide session-vault">
        <p className="field-help">{tr('sessions.sessionForm.passwordsAreStoredInA')}</p>
        {hasSecret && (
          <button type="button" onClick={reveal}>
            {tr('sessions.sessionForm.viewSavedPassword')}
          </button>
        )}
      </div>
    </div>
  );
}
