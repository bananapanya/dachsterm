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
  const selected = value || inherited || 'local';
  return (
    <label>
      {t('api.vars.origin')}
      <select
        value={selected}
        onChange={(event) => {
          const id = event.target.value;
          change(id === inherited ? '' : id);
        }}
      >
        <option value="local">{t('api.request.local')}</option>
        {selected !== 'local' && !ssh.some((p) => p.id === selected) && (
          <option disabled value={selected}>
            {originName(selected, profiles)}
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
