import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { DefaultOrigin } from './DefaultOrigin';
import { CertificateEditor } from './CertificateEditor';
import { call, errorText, type Profile } from '../../../lib/ipc';
import { RequestRows } from '../request/RequestRows';
import { folderName } from '../collections/model';
import type { Row } from '../request/model';
import EnvironmentMatrix from './EnvironmentMatrix';
import {
  useSelectedEnvironment,
  useVariableState,
  variablesChanged,
  type Environment,
  type VariableState,
} from './state';
import '../request/request.css';
import './variables.css';

type Scope = 'environment' | 'collection' | 'global' | 'folder';
type Changes = { revision: string; scope: Scope; env: Environment };
type Props = {
  profiles: Profile[];
  root: string;
  path: string;
  active: boolean;
  onDirtyChange: (dirty: boolean) => void;
};
const empty: Environment = { name: '', variables: [] };
function scoped(state: VariableState, scope: Scope, name: string): Environment {
  if (scope === 'environment')
    return state.environments.find((e) => e.name === name) ?? state.environments[0] ?? empty;
  if (scope === 'collection')
    return { name: '', variables: state.collection, origin: state.collectionOrigin || 'local' };
  return { name: '', variables: scope === 'global' ? state.globals : state[scope] };
}
export default function VariablePane({ profiles, root, path, active, onDirtyChange }: Props) {
  const t = useTranslation();
  const { state, error } = useVariableState(root, path);
  const [activeName] = useSelectedEnvironment(root);
  const [scope, setScope] = useState<Scope>(path ? 'folder' : 'environment'),
    [name, setName] = useState(activeName);
  const [draft, setDraft] = useState<Changes | null>(null),
    [newName, setNewName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false),
    [problem, setProblem] = useState('');
  const changed = useEffectEvent(onDirtyChange);
  const dirty = !!draft;
  const [certificates, setCertificates] = useState(false);
  useEffect(() => {
    changed(dirty);
  }, [dirty]);
  const env = draft?.env ?? (state ? scoped(state, scope, name) : empty);
  const update = (next: Environment) => {
    if (!state) return;
    if (JSON.stringify(next) === JSON.stringify(scoped(state, scope, name))) setDraft(null);
    else setDraft({ revision: draft?.revision ?? state.revision, scope, env: next });
  };
  const choose = (next: Scope, nextName = '') => {
    setScope(next);
    setName(nextName);
    setNewName(null);
    setProblem('');
  };
  const existing = state?.environments.some((e) => e.name === env.name) ?? false;
  const conflict = !!draft && !!state && draft.revision !== state.revision;
  async function save() {
    if (!draft || saving || conflict) return;
    setSaving(true);
    try {
      await call('api_variable_save', {
        root,
        path,
        scope: draft.scope,
        environment: scope === 'environment' ? env.name : null,
        revision: draft.revision,
        production: !!env.production,
        origin: env.origin ?? '',
        variables: env.variables,
      });
      setDraft(null);
      setName(env.name);
      setProblem('');
      window.dispatchEvent(new Event(variablesChanged));
    } catch (e) {
      setProblem(errorText(e));
      window.dispatchEvent(new Event(variablesChanged));
    } finally {
      setSaving(false);
    }
  }
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    if (
      active &&
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === 's' &&
      !document.querySelector('dialog[open]')
    ) {
      e.preventDefault();
      if (!e.repeat) void save();
    }
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => shortcut(e);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return (
    <section className="api-variable-pane" aria-label={t('api.vars.environments')}>
      <header>
        <h2>{[folderName(root), path].filter(Boolean).join(' › ')}</h2>
        <select
          aria-label={t('api.vars.scope')}
          value={scope}
          disabled={dirty}
          onChange={(e) => choose(e.target.value as Scope)}
        >
          {(path ? (['folder'] as const) : (['environment', 'collection', 'global'] as const)).map(
            (s) => (
              <option value={s} key={s}>
                {t(`api.vars.${s}`)}
              </option>
            ),
          )}
        </select>
        <button
          className="primary"
          disabled={!dirty || saving || conflict}
          onClick={() => void save()}
        >
          {t('common.save')}
        </button>
        {dirty && (
          <button
            disabled={saving}
            onClick={() => {
              setDraft(null);
              setProblem('');
            }}
          >
            {t('common.cancel')}
          </button>
        )}
      </header>
      {(error || problem) && <p role="alert">{error || problem}</p>}
      {conflict && <p role="alert">{t('api.vars.conflict')}</p>}
      {!state && !error && <p role="status">{t('api.reading')}</p>}
      {state && (
        <fieldset disabled={saving} className="api-variable-form">
          {scope === 'environment' ? (
            <>
              <div className="api-env-options">
                {!!state.environments.length && (
                  <select
                    disabled={dirty}
                    aria-label={t('api.vars.editEnvironment')}
                    value={env.name}
                    onChange={(e) => choose(scope, e.target.value)}
                  >
                    {!existing && <option>{env.name}</option>}
                    {state.environments.map((e) => (
                      <option key={e.name} value={e.name}>
                        {e.production ? '⚠ ' : ''}
                        {e.name}
                      </option>
                    ))}
                  </select>
                )}
                {newName === null ? (
                  <button disabled={dirty} onClick={() => setNewName('')}>
                    {t('api.vars.addEnvironment')}
                  </button>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const value = newName.trim();
                      if (!value || state.environments.some((v) => v.name === value)) return;
                      setName(value);
                      setNewName(null);
                      update({ ...empty, name: value });
                    }}
                  >
                    <input
                      aria-label={t('api.vars.environmentName')}
                      placeholder={t('api.vars.environmentName')}
                      autoFocus
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                    />
                    <button
                      disabled={
                        !newName.trim() || state.environments.some((e) => e.name === newName.trim())
                      }
                    >
                      {t('common.add')}
                    </button>
                    <button type="button" onClick={() => setNewName(null)}>
                      {t('common.cancel')}
                    </button>
                  </form>
                )}
              </div>
              {env.name && (
                <EnvironmentMatrix
                  key={env.name + ':' + state.revision}
                  root={root}
                  columns={state.environments}
                  profiles={profiles}
                  inherited={state.collectionOrigin || 'local'}
                  env={env}
                  newEnvironment={!existing}
                  dirty={dirty}
                  select={(e) => choose(scope, e.name)}
                  update={update}
                />
              )}
            </>
          ) : (
            <>
              {scope === 'collection' && (
                <>
                  <DefaultOrigin
                    profiles={profiles}
                    value={env.origin || 'local'}
                    change={(origin) => update({ ...env, origin })}
                  />
                  <button type="button" disabled={dirty} onClick={() => setCertificates(true)}>
                    {t('api.cert.title')}
                  </button>
                </>
              )}
              <RequestRows
                key={scope}
                root={root}
                kind="variables"
                rows={env.variables as Row[]}
                change={(variables) => update({ ...env, variables })}
              />
            </>
          )}
        </fieldset>
      )}
      {certificates && state && (
        <CertificateEditor
          root={root}
          path={path}
          initial={state}
          close={() => setCertificates(false)}
        />
      )}
    </section>
  );
}
