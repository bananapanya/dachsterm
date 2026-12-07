import { useState, type ReactNode } from 'react';
import { StepBuilder } from './Capacity';
import { SetupAdvanced, type AdvancedInputs } from './SetupAdvanced';
import { useTranslation } from '../../../lib/i18n';
import { number, stages, templates, type Spec, type Stage, type Template } from './model';
import './setup.css';

function Curve({ items, change }: { items: Stage[]; change: (v: Stage[]) => void }) {
  const t = useTranslation();
  const [dragTop, setDragTop] = useState<number | null>(null);
  const width = 320,
    height = 72,
    end = items.reduce((n, s) => n + s.seconds, 0) || 1,
    top = dragTop ?? Math.ceil(Math.max(2, ...items.map((s) => s.target)) * 1.25);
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
    <div className="api-load-preview">
      <div className="api-load-scale" aria-hidden="true">
        <span>{number(top)}</span>
        <span>0</span>
      </div>
      <svg
        className="api-load-curve"
        onLostPointerCapture={() => setDragTop(null)}
        role="img"
        aria-label={t('api.load.stages')}
      >
        <svg
          width="100%"
          height="100%"
          viewBox={'0 0 ' + width + ' ' + height}
          preserveAspectRatio="none"
        >
          <polyline
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="var(--chart-series-0)"
            points={[{ x: 5, y: height - 5 }, ...line].map((p) => p.x + ',' + p.y).join(' ')}
          />
        </svg>
        {points.map((p, i) => (
          <circle
            key={i}
            cx={(100 * p.x) / width + '%'}
            cy={(100 * p.y) / height + '%'}
            r="4"
            fill="var(--chart-series-0)"
            onPointerDown={(e) => {
              if (e.button !== 0 || e.currentTarget.closest('fieldset:disabled')) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragTop(top);
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
              const y = (height * (e.clientY - box.top)) / box.height;
              const value = Math.max(1, Math.round(((height - 5 - y) / (height - 10)) * top));
              change(items.map((s, j) => (j === i ? { ...s, target: value } : s)));
            }}
          />
        ))}
      </svg>
    </div>
  );
}
type Props = AdvancedInputs & {
  spec: Spec;
  set: (v: Spec) => void;
  mocks: string[];
  environment: ReactNode;
};
export function Setup({ spec, set, mocks, environment, ...advanced }: Props) {
  const { paths } = advanced;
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
      <div className="api-load-plan">
        <section className="api-load-plan-card" aria-label={t('api.load.setupRequests')}>
          <h3>{t('api.load.setupRequests')}</h3>
          <div className="api-load-pair">
            <label>
              {t('api.load.setupMock')}
              <select value={spec.mock} onChange={(e) => patch({ mock: e.target.value })}>
                <option value="">{t('api.load.pickMock')}</option>
                {spec.mock && !mocks.includes(spec.mock) && (
                  <option value={spec.mock} disabled>
                    {spec.mock}
                  </option>
                )}
                {mocks.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label>
              {t('api.vars.environment')}
              {environment}
            </label>
          </div>
          {spec.scenarios.map((s, i) => {
            const edit = (v: Partial<typeof s>) =>
              patch({
                scenarios: spec.scenarios.map((flow, j) => (j === i ? { ...flow, ...v } : flow)),
              });
            const move = (from: number, to: number) => {
              const requests = [...s.requests];
              [requests[from], requests[to]] = [requests[to], requests[from]];
              edit({ requests });
            };
            return (
              <div className="api-load-flow-group" key={i}>
                <div className="api-load-flow">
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
                <ol aria-label={t('api.runner.order')}>
                  {s.requests.map((p, k) => (
                    <li key={k}>
                      <span aria-hidden="true">{k + 1}</span>
                      <span className="api-load-path" title={p}>
                        {p}
                      </span>
                      <div className="api-load-request-actions">
                        {s.requests.length > 1 && (
                          <>
                            <button
                              aria-label={t('api.runner.up', { name: p })}
                              disabled={!k}
                              onClick={() => move(k, k - 1)}
                            >
                              ↑
                            </button>
                            <button
                              aria-label={t('api.runner.down', { name: p })}
                              disabled={k === s.requests.length - 1}
                              onClick={() => move(k, k + 1)}
                            >
                              ↓
                            </button>
                          </>
                        )}
                        <button
                          aria-label={t('common.delete')}
                          onClick={() => edit({ requests: s.requests.filter((_, j) => j !== k) })}
                        >
                          ×
                        </button>
                      </div>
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
              </div>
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
        </section>
        <section className="api-load-plan-card" aria-label={t('api.load.stages')}>
          <div className="api-load-section-title">
            <h3>{t('api.load.stages')}</h3>
            <output>
              {t('api.load.duration', {
                seconds: number(spec.stages.reduce((n, s) => n + s.seconds, 0)),
              })}
            </output>
          </div>
          <div className="api-load-pair">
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
          <Curve items={spec.stages} change={(stages) => patch({ stages })} />
          <div className="api-load-stage-labels" aria-hidden="true">
            <span>#</span>
            <span>{t('api.load.seconds')}</span>
            <span>{t('api.load.target')}</span>
            <span>{t('api.load.ramp')}</span>
          </div>
          {spec.stages.map((s, i) => {
            const edit = (v: Partial<Stage>) =>
              patch({
                stages: spec.stages.map((stage, j) => (j === i ? { ...stage, ...v } : stage)),
              });
            return (
              <div className="api-load-stage" key={i}>
                <span aria-hidden="true">{i + 1}</span>
                <input
                  aria-label={t('api.load.seconds')}
                  type="number"
                  min="1"
                  value={s.seconds}
                  onChange={(e) => edit({ seconds: Number(e.target.value) })}
                />
                <input
                  aria-label={t('api.load.target')}
                  type="number"
                  min="1"
                  value={s.target}
                  onChange={(e) => edit({ target: Number(e.target.value) })}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={s.ramp}
                    onChange={(e) => edit({ ramp: e.target.checked })}
                  />
                  <span className="sr-only">{t('api.load.ramp')}</span>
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
          {spec.limit && (
            <details className="api-load-advanced api-load-capacity">
              <summary>{t('api.load.limit')}</summary>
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
            </details>
          )}
        </section>
      </div>
      <SetupAdvanced spec={spec} patch={patch} {...advanced} />
    </div>
  );
}
