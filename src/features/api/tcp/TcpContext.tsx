import { SourcePicker } from '../../../components/SourcePicker';
import { useTranslation } from '../../../lib/i18n';
import type { OriginAccess, useRequestOrigin } from '../request/useRequestOrigin';
import type { Environment } from '../variables/state';

export function TcpContext({
  disabled,
  origin,
  env,
  environments,
  chooseEnv,
  profiles,
  live,
}: Pick<OriginAccess, 'profiles' | 'live'> & {
  disabled: boolean;
  origin: ReturnType<typeof useRequestOrigin>;
  env: string;
  environments: Environment[];
  chooseEnv(name: string): void;
}) {
  const t = useTranslation();
  return (
    <fieldset className="tcp-context" disabled={disabled}>
      <SourcePicker
        labels={{
          legend: t('api.origin.connection'),
          local: t('api.request.local'),
          remote: t('api.origin.throughSsh'),
        }}
        inheritance={{
          ...origin.inherit,
          label: t('api.origin.inherit', { name: origin.inherit.label }),
        }}
        source={origin.picker}
        profiles={profiles}
        live={live}
      />
      <label>
        {t('api.vars.variableEnvironment')}
        <select
          aria-label={t('api.tcp.environment')}
          value={env}
          onChange={(e) => chooseEnv(e.target.value)}
        >
          <option value="">{t('api.vars.notSelected')}</option>
          {environments.map((e) => (
            <option key={e.name}>{e.name}</option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}
