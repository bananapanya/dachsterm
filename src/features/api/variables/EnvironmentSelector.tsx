import { useTranslation } from '../../../lib/i18n';
import type { Environment } from './state';

export function EnvironmentSelector({
  environments,
  name,
  select,
  edit,
}: {
  environments: Environment[];
  name: string;
  select: (s: string) => void;
  edit?: () => void;
}) {
  const t = useTranslation();
  const production = environments.some((e) => e.name === name && e.production);
  return (
    <select
      className={production ? 'api-production' : undefined}
      aria-label={t('api.vars.environment')}
      value={name ? 'env:' + name : ''}
      onChange={(e) => {
        if (e.target.value === 'edit') edit?.();
        else select(e.target.value.slice(4));
      }}
    >
      <option value="">{t('api.vars.noEnvironment')}</option>
      {name && !environments.some((e) => e.name === name) && (
        <option disabled value={'env:' + name}>
          {name}
        </option>
      )}
      {environments.map((e) => (
        <option key={e.name} value={'env:' + e.name}>
          {e.production ? '⚠ ' : ''}
          {e.name}
        </option>
      ))}
      {edit && <option value="edit">{t('api.vars.editEnvironment')}</option>}
    </select>
  );
}
