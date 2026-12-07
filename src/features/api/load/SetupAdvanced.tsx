import { useTranslation } from '../../../lib/i18n';
import type { Profile } from '../../../lib/ipc';
import { Criteria } from './Criteria';
import { ThinkTime } from './ThinkTime';
import type { Spec } from './model';

export type AdvancedInputs = {
  paths: string[];
  profiles: Profile[];
  live: (id: string) => boolean;
  pickData: () => void;
  clearData?: () => void;
  data: string;
};
type Props = AdvancedInputs & { spec: Spec; patch: (v: Partial<Spec>) => void };

export function SetupAdvanced({
  spec,
  patch,
  paths,
  profiles,
  live,
  pickData,
  clearData,
  data,
}: Props) {
  const t = useTranslation();
  return (
    <details className="api-load-advanced">
      <summary>
        {t('api.runner.advanced')}
        {data && <small>{data}</small>}
      </summary>
      <div className="api-load-advanced-fields">
        <fieldset>
          <legend>{t('api.load.settings')}</legend>
          <div className="api-load-fields">
            {(['warmupSeconds', 'maxUsers', 'pacingMs', 'timeoutMs'] as const).map((key) => (
              <label key={key}>
                {t(('api.load.' + key) as 'api.load.maxUsers')}
                <input
                  type="number"
                  min={key === 'maxUsers' ? 1 : 0}
                  value={spec[key] ?? ''}
                  onChange={(e) =>
                    patch({ [key]: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                />
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>{t('api.runner.dataFile')}</legend>
          <div className="api-load-file">
            <button onClick={pickData}>{t('api.load.data')}</button>
            {data && <span>{data}</span>}
            {clearData && <button onClick={clearData}>{t('api.load.clearData')}</button>}
          </div>
          <div className="api-load-fields">
            <label>
              {t('api.load.distribution')}
              <select
                value={spec.dataMode ?? 'sequential'}
                onChange={(e) => patch({ dataMode: e.target.value as Spec['dataMode'] })}
              >
                {(['sequential', 'unique', 'random'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(('api.load.' + k) as 'api.load.random')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={spec.dataEnd === 'stop'}
                onChange={(e) => patch({ dataEnd: e.target.checked ? 'stop' : 'wrap' })}
              />
              {t('api.load.endData')}
            </label>
          </div>
        </fieldset>
        <ThinkTime spec={spec} patch={patch} paths={paths} />
        <Criteria
          rows={spec.criteria ?? []}
          paths={paths}
          change={(criteria) => patch({ criteria })}
        />
        <label>
          <input
            type="checkbox"
            checked={!!spec.rawSamples}
            onChange={(e) => patch({ rawSamples: e.target.checked })}
          />
          {t('api.load.rawSamples')}
        </label>
        {profiles.some((p) => p.protocol === 'ssh' && live(p.id)) && (
          <fieldset>
            <legend>{t('api.load.observers')}</legend>
            {profiles
              .filter((p) => p.protocol === 'ssh' && live(p.id))
              .map((p) => {
                const row = spec.monitors?.find((s) => s.profileId === p.id);
                return (
                  <div key={p.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!row}
                        onChange={(e) =>
                          patch({
                            monitors: e.target.checked
                              ? [...(spec.monitors ?? []), { profileId: p.id }]
                              : spec.monitors?.filter((s) => s.profileId !== p.id),
                          })
                        }
                      />
                      {p.name}
                    </label>
                    {row && p.kube && (
                      <input
                        aria-label={t('api.load.namespace')}
                        placeholder={t('api.load.namespace')}
                        value={row.namespace ?? ''}
                        onChange={(e) =>
                          patch({
                            monitors: spec.monitors?.map((s) =>
                              s === row ? { ...s, namespace: e.target.value } : s,
                            ),
                          })
                        }
                      />
                    )}
                  </div>
                );
              })}
          </fieldset>
        )}
      </div>
    </details>
  );
}
