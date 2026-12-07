import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { blankProfile, call, errorText, type Profile, type Snapshot } from '../../lib/ipc';
import { groupPath, matchesSession, sessionDestination } from './model';
import { JumpEditor } from './JumpEditor';
import './sessionManager.css';

export type SessionOptions = Partial<
  Pick<
    Profile,
    | 'port'
    | 'auth'
    | 'keyPath'
    | 'encoding'
    | 'timeout'
    | 'keepalive'
    | 'jumpIds'
    | 'tags'
    | 'favorite'
    | 'sortOrder'
  >
> & { groupId?: string };
export type SessionTemplate = { id: string; name: string; options: SessionOptions };
const labels: Record<keyof SessionOptions, string> = {
  get port() {
    return tr('common.port');
  },
  get auth() {
    return tr('sessions.sessionManager.authenticationMethod');
  },
  get keyPath() {
    return tr('sessions.sessionManager.privateKeyPath');
  },
  get encoding() {
    return tr('sessions.sessionManager.encoding');
  },
  get timeout() {
    return tr('sessions.sessionManager.timeout');
  },
  keepalive: 'KeepAlive',
  get jumpIds() {
    return tr('sessions.sessionManager.jumpHostRelationship');
  },
  get tags() {
    return tr('sessions.sessionManager.tag');
  },
  get favorite() {
    return tr('tree.favorites');
  },
  get sortOrder() {
    return tr('sessions.sessionManager.sortOrder');
  },
  get groupId() {
    return tr('sessions.sessionManager.group');
  },
};
export function SessionManager({ snapshot, changed }: { snapshot: Snapshot; changed: () => void }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [options, setOptions] = useState<SessionOptions>({});
  const [templates, setTemplates] = useState<SessionTemplate[]>([]);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<{ expected: Profile[]; options: SessionOptions } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    call<SessionTemplate[]>('session_templates')
      .then(setTemplates)
      .catch((e) => setMessage(errorText(e)));
  }, []);
  const visible = snapshot.profiles.filter((p) => matchesSession(p, query, snapshot.groups));
  const base = { ...blankProfile(), ...options };
  function field<K extends keyof SessionOptions>(key: K, value: SessionOptions[K]) {
    setOptions((o) => ({ ...o, [key]: value }));
    setPreview(null);
  }
  async function apply() {
    if (!preview) return;
    setBusy(true);
    try {
      const count = await call<number>('session_batch', preview);
      setMessage(tr('sessions.sessionManager.changesCompletedBackupSavedBefore', { count }));
      setPreview(null);
      changed();
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveTemplate(template: SessionTemplate, remove = false) {
    setBusy(true);
    try {
      await call('template_save', { template, remove });
      setTemplates(await call<SessionTemplate[]>('session_templates'));
      setMessage(
        remove
          ? tr('sessions.sessionManager.templateDeleted')
          : tr('sessions.sessionManager.templateSaved'),
      );
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="settings-data session-manager"
      aria-label={tr('sessions.sessionManager.advancedSessionManagement')}
    >
      <section className="dialog-section">
        <h3>{tr('sessions.sessionManager.1SelectSessionToModify')}</h3>
        <p>{tr('sessions.sessionManager.searchConditionsWithSpaceExample')}</p>
        <div className="manager-search">
          <input
            type="search"
            aria-label={tr('sessions.sessionManager.targetResourceSearch')}
            placeholder={tr('sessions.sessionManager.nameHostTagGroupUser')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            disabled={busy}
            onClick={() => {
              setSelected(visible.map((p) => p.id));
              setPreview(null);
            }}
          >
            {tr('sessions.sessionManager.selectAllSearchResults')}
          </button>
          <button
            onClick={() => {
              setSelected([]);
              setPreview(null);
            }}
          >
            {tr('sessions.sessionManager.deselect')}
          </button>
        </div>
        <div className="transfer-rows manager-rows">
          {visible.map((p) => (
            <label className="checkbox" key={p.id}>
              <input
                type="checkbox"
                checked={selected.includes(p.id)}
                onChange={(e) => {
                  setSelected(
                    e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                  );
                  setPreview(null);
                }}
              />
              <span>
                <strong>{p.name}</strong>
                <small>
                  {[sessionDestination(p), groupPath(p.groupId, snapshot.groups)]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
            </label>
          ))}
          {!visible.length && (
            <p className="dialog-empty">
              {tr('sessions.sessionManager.noSessionsMatchTheCriteria')}
            </p>
          )}
        </div>
        <p className="field-help">
          {richText('sessions.sessionManager.selectedItemsSearchResults', {
            value1: selected.length,
            value2: visible.length,
          })}
        </p>
      </section>
      <section className="dialog-section">
        <h3>{tr('sessions.sessionManager.2ItemToChange')}</h3>
        <p>{tr('sessions.sessionManager.onlySelectedItemsWillBe')}</p>
        <label className="manager-template">
          {tr('sessions.sessionManager.loadTemplate')}
          <select
            value=""
            onChange={(e) => {
              const t = templates.find((t) => t.id === e.target.value);
              if (t) {
                setOptions(t.options);
                setPreview(null);
              }
            }}
          >
            <option value="">{tr('sessions.sessionManager.selectTemplate')}</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <div className="form-grid manager-fields">
          {(Object.keys(labels) as (keyof SessionOptions)[]).map((key) => (
            <div
              key={key}
              className={`manager-field${key === 'jumpIds' ? ' wide' : ''}`}
              data-on={options[key] !== undefined && options[key] !== null}
            >
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={options[key] !== undefined && options[key] !== null}
                  onChange={(e) => {
                    if (e.target.checked) field(key, key === 'groupId' ? '' : (base[key] ?? []));
                    else {
                      setOptions((o) => {
                        const next = { ...o };
                        delete next[key];
                        return next;
                      });
                      setPreview(null);
                    }
                  }}
                />
                {richText('sessions.sessionManager.changed', { value1: labels[key] })}
              </label>
              {options[key] !== undefined &&
                options[key] !== null &&
                (key === 'jumpIds' ? (
                  <JumpEditor
                    profile={base}
                    profiles={snapshot.profiles}
                    change={(ids) => field('jumpIds', ids)}
                  />
                ) : key === 'groupId' ? (
                  <select
                    aria-label={tr('sessions.sessionManager.batchGroup')}
                    value={options.groupId}
                    onChange={(e) => field(key, e.target.value)}
                  >
                    <option value="">{tr('sessions.sessionManager.noGroup')}</option>
                    {snapshot.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {groupPath(g.id, snapshot.groups)}
                      </option>
                    ))}
                  </select>
                ) : key === 'auth' ? (
                  <select
                    aria-label={tr('sessions.sessionManager.batchAuthentication')}
                    value={options.auth}
                    onChange={(e) => field(key, e.target.value as Profile['auth'])}
                  >
                    {['password', 'key', 'agent', 'interactive'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : key === 'favorite' ? (
                  <label className="checkbox">
                    <input
                      aria-label={tr('sessions.sessionManager.batchFavorite')}
                      type="checkbox"
                      checked={options.favorite}
                      onChange={(e) => field(key, e.target.checked)}
                    />
                    {tr('sessions.sessionManager.markAsFavorite')}
                  </label>
                ) : (
                  <input
                    aria-label={tr('sessions.sessionManager.batch', { value1: labels[key] })}
                    type={
                      ['port', 'timeout', 'keepalive', 'sortOrder'].includes(key)
                        ? 'number'
                        : 'text'
                    }
                    value={
                      key === 'tags' ? (options.tags ?? []).join(',') : String(options[key] ?? '')
                    }
                    onChange={(e) =>
                      field(
                        key,
                        key === 'tags'
                          ? e.target.value.split(',')
                          : ['port', 'timeout', 'keepalive', 'sortOrder'].includes(key)
                            ? Number(e.target.value)
                            : e.target.value,
                      )
                    }
                    onBlur={() => {
                      if (key === 'tags')
                        field('tags', (options.tags ?? []).map((v) => v.trim()).filter(Boolean));
                    }}
                  />
                ))}
            </div>
          ))}
        </div>
        <div className="manager-save">
          <input
            aria-label={tr('sessions.sessionManager.saveThisSettingAsA')}
            value={name}
            maxLength={200}
            placeholder={tr('sessions.sessionManager.templateName')}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            disabled={busy || !name.trim() || !Object.keys(options).length}
            onClick={() => void saveTemplate({ id: crypto.randomUUID(), name, options })}
          >
            {tr('sessions.sessionManager.saveNewTemplate')}
          </button>
        </div>
        {templates.length > 0 && (
          <details className="manager-templates">
            <summary>
              {richText('sessions.sessionManager.savedTemplates', { value1: templates.length })}
            </summary>
            {templates.map((t) => (
              <div key={t.id}>
                <span>{t.name}</span>
                <button disabled={busy} onClick={() => void saveTemplate(t, true)}>
                  {tr('common.delete')}
                </button>
              </div>
            ))}
          </details>
        )}
      </section>
      <section className="dialog-section">
        <h3>{tr('sessions.sessionManager.3ConfirmAndApply')}</h3>
        <p>{tr('sessions.sessionManager.jumpHostPortAuthenticationAnd')}</p>
        <div>
          <button
            className="primary"
            disabled={busy || !selected.length || !Object.keys(options).length}
            onClick={() =>
              setPreview({
                expected: snapshot.profiles.filter((p) => selected.includes(p.id)),
                options: structuredClone(options),
              })
            }
          >
            {tr('sessions.sessionManager.previewChanges')}
          </button>
        </div>
        {preview && (
          <div className="transfer-preview">
            <h4>
              {richText('sessions.sessionManager.sessionChangesConfirmed', {
                value1: preview.expected.length,
              })}
            </h4>
            {preview.expected.map((p) => (
              <div key={p.id}>
                <strong>
                  {p.name} · {p.host}
                </strong>
                <ul>
                  {Object.entries(preview.options)
                    .filter(([, v]) => v !== null)
                    .map(([k, v]) => (
                      <li key={k}>
                        {labels[k as keyof SessionOptions]}:{' '}
                        {JSON.stringify(p[k as keyof Profile] ?? '')} → {JSON.stringify(v)}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
            <div className="manager-apply">
              <button onClick={() => setPreview(null)}>{tr('common.cancel')}</button>
              <button className="primary" disabled={busy} onClick={() => void apply()}>
                {tr('sessions.sessionManager.createBackupAndApplyIn')}
              </button>
            </div>
          </div>
        )}
      </section>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
