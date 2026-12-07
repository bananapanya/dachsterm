import { useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { DefaultOrigin } from './DefaultOrigin';
import { useEditableRows } from '../request/useEditableRows';
import { call, errorText, type Profile } from '../../../lib/ipc';
import type { Environment, EnvRow } from './state';

function EnvCell({
  root,
  environment,
  row,
  update,
  existing,
}: {
  root: string;
  environment: string;
  row: EnvRow;
  update: (row: EnvRow) => void;
  existing: boolean;
}) {
  const t = useTranslation();
  const [reveal, setReveal] = useState(false),
    [revealed, setRevealed] = useState<string | null>(null),
    [error, setError] = useState('');
  const [revealing, setRevealing] = useState(false);
  async function show() {
    if (reveal) {
      setReveal(false);
      setRevealed(null);
      return;
    }
    if (row.value !== undefined || !row.hasSecret || !existing) {
      setReveal(true);
      return;
    }
    setRevealing(true);
    try {
      const result = await call<string | null>('api_variable_reveal', {
        root,
        environment,
        name: row.name,
      });
      setRevealed(result);
      setReveal(true);
      setError('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRevealing(false);
    }
  }
  return (
    <div className="api-env-cell">
      <input
        aria-label={t('api.request.value')}
        type={row.secret && !reveal ? 'password' : 'text'}
        autoComplete="off"
        value={row.value ?? (reveal ? revealed : null) ?? ''}
        placeholder={row.secret && row.hasSecret ? '••••' : undefined}
        onChange={(e) => {
          setRevealed(null);
          update({ ...row, value: e.target.value });
        }}
      />
      <div className="api-env-options">
        <label>
          <input
            type="checkbox"
            checked={!!row.secret}
            onChange={(e) => {
              setReveal(false);
              setRevealed(null);
              update({
                ...row,
                secret: e.target.checked,
                value: '',
                personal: undefined,
                hasSecret: false,
              });
            }}
          />
          {t('api.vars.secret')}
        </label>
        {row.secret ? (
          <button
            type="button"
            disabled={revealing}
            aria-pressed={reveal}
            onClick={() => void show()}
          >
            {t(reveal ? 'api.vars.hide' : 'api.request.showSecret')}
          </button>
        ) : (
          <label>
            <input
              type="checkbox"
              checked={row.personal !== undefined}
              onChange={(e) =>
                update({ ...row, personal: e.target.checked ? (row.value ?? '') : undefined })
              }
            />
            {t('api.vars.personal')}
          </label>
        )}
      </div>
      {row.personal !== undefined && !row.secret && (
        <input
          aria-label={t('api.vars.personal')}
          value={row.personal}
          onChange={(e) => update({ ...row, personal: e.target.value })}
        />
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

export default function EnvironmentMatrix({
  root,
  columns,
  profiles,
  inherited,
  env,
  update,
  select,
  dirty,
  newEnvironment,
}: {
  root: string;
  columns: Environment[];
  profiles: Profile[];
  inherited: string;
  env: Environment;
  update: (env: Environment) => void;
  select: (env: Environment) => void;
  dirty: boolean;
  newEnvironment: boolean;
}) {
  const t = useTranslation();
  const others = columns.filter((e) => e.name !== env.name);
  const all = [env, ...others];
  const variables = useEditableRows<EnvRow, EnvRow>(
    env.variables,
    { name: '', value: '' },
    (row): row is EnvRow => !!row.name.trim(),
    (variables) => update({ ...env, variables }),
  );
  const rows = [
    ...variables.rows.map((row, index) => ({ row, index })),
    ...[...new Set(others.flatMap((e) => e.variables.map((v) => v.name)))]
      .filter((name) => !env.variables.some((v) => v.name === name))
      .map((name) => ({ row: { name } as EnvRow, index: -1 })),
  ];
  const replace = (i: number, row: EnvRow) => {
    if (i < 0) update({ ...env, variables: [...env.variables, row] });
    else variables.edit(i, row);
  };
  return (
    <>
      <div className="api-env-options">
        <label>
          <input
            type="checkbox"
            checked={!!env.production}
            onChange={(e) => update({ ...env, production: e.target.checked })}
          />
          {t('api.vars.production')}
        </label>
        <DefaultOrigin
          profiles={profiles}
          value={env.origin ?? ''}
          inherited={inherited}
          change={(origin) => update({ ...env, origin })}
        />
      </div>
      <div
        className="api-env-scroll"
        role="region"
        aria-label={t('api.vars.environments')}
        tabIndex={0}
      >
        <table className="api-env-matrix">
          <thead>
            <tr>
              <th scope="col">{t('api.vars.variable')}</th>
              {all.map((e, i) => (
                <th
                  key={e.name}
                  scope="col"
                  className={e.production ? 'api-production' : undefined}
                >
                  {i === 0 ? (
                    (e.production ? '⚠ ' : '') + e.name
                  ) : (
                    <button disabled={dirty} onClick={() => select(e)}>
                      {e.production ? '⚠ ' : ''}
                      {e.name}
                    </button>
                  )}
                </th>
              ))}
              <th scope="col">{t('api.request.description')}</th>
              <th aria-label={t('common.delete')} />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ row, index }, n) => (
              <tr key={index >= 0 ? 'existing-' + n : 'absent-' + row.name}>
                <th scope="row">
                  {index < 0 ? (
                    row.name
                  ) : (
                    <input
                      aria-label={t('api.request.rowName', { row: n + 1 })}
                      readOnly={!!row.hasSecret}
                      value={row.name}
                      onChange={(e) =>
                        replace(index, {
                          ...row,
                          name: e.target.value,
                          ...(row.secret ? { hasSecret: false } : {}),
                        })
                      }
                    />
                  )}
                </th>
                <td>
                  {index < 0 ? (
                    <button onClick={() => replace(index, { name: row.name, value: '' })}>
                      {t('common.add')}
                    </button>
                  ) : (
                    <EnvCell
                      key={
                        env.name +
                        ':' +
                        (row.hasSecret ? row.name : '') +
                        ':' +
                        String(row.hasSecret) +
                        ':' +
                        String(row.secret)
                      }
                      root={root}
                      environment={env.name}
                      row={row}
                      update={(next) => replace(index, next)}
                      existing={!newEnvironment}
                    />
                  )}
                </td>
                {others.map((e) => {
                  const v = e.variables.find((r) => r.name === row.name);
                  return (
                    <td key={e.name}>
                      {v?.secret ? (v.hasSecret ? '••••' : '—') : (v?.personal ?? v?.value ?? '—')}
                    </td>
                  );
                })}
                <td>
                  {index >= 0 && (
                    <input
                      aria-label={t('api.request.rowDescription', { row: n + 1 })}
                      value={row.description ?? ''}
                      onChange={(e) => replace(index, { ...row, description: e.target.value })}
                    />
                  )}
                </td>
                <td>
                  {index >= 0 && (
                    <button
                      aria-label={t('api.request.removeRow', { row: n + 1 })}
                      disabled={variables.isBlank(index)}
                      onClick={() => variables.remove(index)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
