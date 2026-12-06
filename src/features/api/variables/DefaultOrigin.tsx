import { useTranslation } from '../../../lib/i18n';
import type { Profile } from '../../../lib/ipc';
import { filterSessions } from '../../../lib/sourceLink';
import { originName } from '../request/origin';

export function DefaultOrigin({
  profiles,
  value,
  inherited,
  change,
}: {
  profiles: Profile[];
  value: string;
  inherited?: string;
  change: (id: string) => void;
}) {
  const t = useTranslation();
  const ssh = filterSessions(profiles, '');
  return (
    <label>
      {t('api.vars.origin')}
      <select value={value} onChange={(e) => change(e.target.value)}>
        {inherited !== undefined && (
          <option value="">
            {t('api.origin.inherit', { name: originName(inherited, profiles) })}
          </option>
        )}
        <option value="local">{t('api.request.local')}</option>
        {value && value !== 'local' && !ssh.some((p) => p.id === value) && (
          <option disabled value={value}>
            {originName(value, profiles)}
          </option>
        )}
        {ssh.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}
