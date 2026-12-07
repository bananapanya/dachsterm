import { SourcePicker } from '../../../components/SourcePicker';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import type { OriginAccess, useRequestOrigin } from '../request/useRequestOrigin';
import type { Environment } from '../variables/state';
import type { Config } from './model';

export function TcpRequestHeader({
  name,
  mock,
  boundPort,
  config,
  edit,
  dirty,
  save,
  connect,
  disconnect,
  status,
  disabled,
  origin,
  env,
  environments,
  chooseEnv,
  profiles,
  live,
}: Pick<OriginAccess, 'profiles' | 'live'> & {
  name: string;
  mock: boolean;
  boundPort?: number;
  config: Config;
  edit(value: Partial<Config>): void;
  dirty: boolean;
  save(): void;
  connect(): void;
  disconnect(): void;
  status: string;
  disabled: boolean;
  origin: ReturnType<typeof useRequestOrigin>;
  env: string;
  environments: Environment[];
  chooseEnv(name: string): void;
}) {
  const t = useTranslation();
  const host = mock ? '127.0.0.1' : config.host;
  return (
    <header className="tcp-request-header">
      <div className="tcp-request-heading">
        <strong title={name}>{name}</strong>
        <label className="tcp-request-environment" title={t('api.vars.variableEnvironment')}>
          <span>{t('api.vars.variableEnvironment')}</span>
          <Icon name="snippet" size={14} />
          <select
            aria-label={t('api.tcp.environment')}
            disabled={disabled}
            value={env}
            onChange={(e) => chooseEnv(e.target.value)}
          >
            <option value="">{t('api.vars.notSelected')}</option>
            {environments.map((e) => (
              <option key={e.name}>{e.name}</option>
            ))}
          </select>
        </label>
        <button disabled={!dirty} onClick={save}>
          {t('common.save')}
        </button>
      </div>
      <div className="tcp-endpoint">
        <label>
          {t(mock ? 'api.tcp.listenAddress' : 'api.tcp.host')}
          <input
            spellCheck={false}
            disabled={disabled}
            title={host}
            readOnly={mock}
            value={host}
            onChange={(e) => edit({ host: e.target.value })}
          />
        </label>
        <label>
          {t(mock ? 'api.tcp.listenPort' : 'api.tcp.port')}
          <input
            disabled={disabled}
            type="number"
            min={0}
            max={65535}
            value={mock && boundPort ? boundPort : config.port}
            onChange={(e) => edit({ port: Number(e.target.value) })}
          />
        </label>
        {disabled ? (
          <button onClick={disconnect}>
            {t(mock ? 'api.tcp.stopMock' : 'api.tcp.disconnect')}
          </button>
        ) : (
          <button
            className="primary"
            disabled={mock ? config.tls : !origin.source || !config.port}
            onClick={connect}
          >
            {t(mock ? 'api.tcp.listen' : 'api.tcp.connect')}
          </button>
        )}
      </div>
      {!mock && (
        <fieldset className="tcp-context" disabled={disabled}>
          <SourcePicker
            labels={{
              legend: t('api.origin.connection'),
              local: t('api.request.local'),
              remote: t('api.origin.throughSsh'),
            }}
            source={origin.picker}
            profiles={profiles}
            live={live}
            disconnected={origin.needsAttention && origin.picker.link.status === 'none'}
          />
          {origin.missing && (
            <span className="tcp-origin-missing" role="alert">
              {origin.label}
            </span>
          )}
        </fieldset>
      )}
      {disabled && <output>{status}</output>}
    </header>
  );
}
