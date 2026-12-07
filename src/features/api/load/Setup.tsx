import { StepBuilder } from './Capacity';
import { ThinkTime } from './ThinkTime';
import { Criteria } from './Criteria';
import { useTranslation } from '../../../lib/i18n';
import type { Profile } from '../../../lib/ipc';
import { number, stages, templates, type Spec, type Stage, type Template } from './model';

function Curve({ items, change }: { items: Stage[]; change: (v: Stage[]) => void }) {
  const t = useTranslation();
  const width = 320,
    height = 72,
    end = items.reduce((n, s) => n + s.seconds, 0) || 1,
    top = Math.max(2, ...items.map((s) => s.target)) * 1.25;
  let seconds = 0;
  const points: { x: number; y: number }[] = [];
  for (const s of items) {
    seconds += s.seconds;
    points.push({
      x: 5 + (seconds / end) * (width - 10),
      y: height - 5 - (s.target / top) * (height - 10),
    });
  }
  const line = points.flatMap((p, i) =>
    items[i].ramp ? [p] : [{ x: i ? points[i - 1].x : 5, y: p.y }, p],
  );
  return (
    <svg
      className="api-load-curve"
      viewBox={'0 0 ' + width + ' ' + height}
      role="img"
      aria-label={t('api.load.stages')}
    >
      <polyline
        fill="none"
        stroke="var(--chart-series-0)"
        points={[{ x: 5, y: height - 5 }, ...line].map((p) => p.x + ',' + p.y).join(' ')}
      />
      {points.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r="4"
          fill="var(--chart-series-0)"
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
            const value = Math.max(1, Math.round((1 - (e.clientY - box.top) / box.height) * top));
            change(items.map((s, j) => (j === i ? { ...s, target: value } : s)));
          }}
        />
      ))}
    </svg>
  );
}
type Props = {
  spec: Spec;
  set: (v: Spec) => void;
  mocks: string[];
  paths: string[];
  profiles: Profile[];
  live: (id: string) => boolean;
  pickData: () => void;
  data: string;
};
export function Setup({ spec, set, mocks, paths, profiles, live, pickData, data }: Props) {
  const t = useTranslation(),
    patch = (changes: Partial<Spec>) => set({ ...spec, ...changes });
  const selectTemplate = (v: Template) =>
    patch({
      template: v,
      stages: stages(v),
      maxUsers: Math.max(spec.maxUsers, ...stages(v).map((s) => s.target)),
      limit: v === 'limit' ? { p95Ms: 300, errorPercent: 1, minSamples: 1 } : undefined,
    });
  return (
    <div className="api-load-setup">
      <div className="api-load-row">
        <label>
          {t('api.load.template')}
          <select
            value={spec.template}
            onChange={(e) => selectTemplate(e.target.value as Template)}
          >
            {templates.map((v) => (
              <option key={v} value={v}>
                {t(('api.load.' + v) as 'api.load.smoke')}
              </option>
            ))}
          </select>
        </label>
        <label>
          Mock
          <select value={spec.mock} onChange={(e) => patch({ mock: e.target.value })}>
            <option value="">{t('api.load.pickMock')}</option>
            {mocks.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          {t('api.load.model')}
          <select
            value={spec.model}
            onChange={(e) => patch({ model: e.target.value as Spec['model'] })}
          >
            <option value="closed">{t('api.load.closed')}</option>
            <option value="open">{t('api.load.open')}</option>
          </select>
        </label>
      </div>
      <fieldset>
        <legend>{t('api.load.stages')}</legend>
        <Curve items={spec.stages} change={(stages) => patch({ stages })} />
        {spec.stages.map((s, i) => {
          const edit = (v: Partial<Stage>) =>
            patch({
              stages: spec.stages.map((stage, j) => (j === i ? { ...stage, ...v } : stage)),
            });
          return (
            <div className="api-load-row api-load-stage" key={i}>
              <label>
                {t('api.load.seconds')}
                <input
                  type="number"
                  min="1"
                  value={s.seconds}
                  onChange={(e) => edit({ seconds: Number(e.target.value) })}
                />
              </label>
              <label>
                {t('api.load.target')}
                <input
                  type="number"
                  min="1"
                  value={s.target}
                  onChange={(e) => edit({ target: Number(e.target.value) })}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={s.ramp}
                  onChange={(e) => edit({ ramp: e.target.checked })}
                />
                {t('api.load.ramp')}
              </label>
              <button
                aria-label={t('common.delete')}
                disabled={spec.stages.length === 1}
                onClick={() => patch({ stages: spec.stages.filter((_, j) => j !== i) })}
              >
                ×
              </button>
            </div>
          );
        })}
        <button
          onClick={() =>
            patch({ stages: [...spec.stages, { seconds: 30, target: 1, ramp: false }] })
          }
        >
          {t('api.load.addStage')}
        </button>
      </fieldset>
      <fieldset>
        <legend>{t('api.load.flows')}</legend>
        {spec.scenarios.map((s, i) => {
          const edit = (v: Partial<typeof s>) =>
            patch({
              scenarios: spec.scenarios.map((flow, j) => (j === i ? { ...flow, ...v } : flow)),
            });
          return (
            <section key={i}>
              <div className="api-load-row api-load-flow">
                <label>
                  {t('api.load.flow')}
                  <input value={s.name} onChange={(e) => edit({ name: e.target.value })} />
                </label>
                <label>
                  {t('api.load.weight')}
                  <input
                    type="number"
                    min="1"
                    value={s.weight}
                    onChange={(e) => edit({ weight: Number(e.target.value) })}
                  />
                </label>
                <button
                  aria-label={t('common.delete')}
                  disabled={spec.scenarios.length === 1}
                  onClick={() => patch({ scenarios: spec.scenarios.filter((_, j) => i !== j) })}
                >
                  ×
                </button>
              </div>
              <ol>
                {s.requests.map((p, k) => (
                  <li key={k}>
                    {p}{' '}
                    <button
                      aria-label={t('common.delete')}
                      onClick={() => edit({ requests: s.requests.filter((_, j) => j !== k) })}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ol>
              <select
                aria-label={t('api.load.addRequest')}
                value=""
                onChange={(e) => {
                  if (e.target.value) edit({ requests: [...s.requests, e.target.value] });
                }}
              >
                <option value="">{t('api.load.addRequest')}</option>
                {paths.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </section>
          );
        })}
        <button
          onClick={() =>
            patch({
              scenarios: [
                ...spec.scenarios,
                { name: String(spec.scenarios.length + 1), weight: 1, requests: [] },
              ],
            })
          }
        >
          {t('api.load.addFlow')}
        </button>
      </fieldset>
      <div className="api-load-row">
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
      <div className="api-load-row">
        <button onClick={pickData}>{t('api.load.data')}</button>
        {data}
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
      {spec.limit && (
        <fieldset>
          <legend>{t('api.load.limit')}</legend>
          <StepBuilder
            apply={(stages) =>
              patch({
                stages,
                maxUsers:
                  spec.model === 'closed'
                    ? Math.max(spec.maxUsers, ...stages.map((s) => s.target))
                    : spec.maxUsers,
              })
            }
          />
          <div className="api-load-row">
            {(['p95Ms', 'errorPercent', 'minSamples'] as const).map((key) => (
              <label key={key}>
                {t(('api.load.' + key) as 'api.load.minSamples')}
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={spec.limit![key]}
                  onChange={(e) =>
                    patch({ limit: { ...spec.limit!, [key]: Number(e.target.value) } })
                  }
                />
              </label>
            ))}
          </div>
        </fieldset>
      )}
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
      <output>
        {t('api.load.duration', {
          seconds: number(spec.stages.reduce((n, s) => n + s.seconds, 0)),
        })}
      </output>
    </div>
  );
}
