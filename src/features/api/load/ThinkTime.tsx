import { useTranslation } from '../../../lib/i18n';
import { type Spec, type WaitSetting } from './model';
const modes = ['none', 'fixed', 'uniform', 'normal'] as const;
function Timing({ value, set }: { value: WaitSetting; set: (s: WaitSetting) => void }) {
  const t = useTranslation();
  return (
    <div className="api-load-row">
      <label>
        {t('api.load.wait')}
        <select
          value={value.mode}
          onChange={(e) => set({ ...value, mode: e.target.value as WaitSetting['mode'] })}
        >
          {modes.map((k) => (
            <option key={k} value={k}>
              {t(('api.load.' + k) as 'api.load.normal')}
            </option>
          ))}
        </select>
      </label>
      {value.mode !== 'none' && (
        <label>
          {t(value.mode === 'normal' ? 'api.load.mean' : 'api.load.thinkMs')}
          <input
            type="number"
            min="0"
            max="600000"
            value={value.value}
            onChange={(e) => set({ ...value, value: Number(e.target.value) })}
          />
        </label>
      )}
      {(value.mode === 'uniform' || value.mode === 'normal') && (
        <label>
          {t(value.mode === 'normal' ? 'api.load.stddev' : 'api.load.maxThinkMs')}
          <input
            type="number"
            min="0"
            max="600000"
            value={value.spread}
            onChange={(e) => set({ ...value, spread: Number(e.target.value) })}
          />
        </label>
      )}
    </div>
  );
}
export function ThinkTime({
  spec,
  patch,
  paths,
}: {
  spec: Spec;
  patch: (s: Partial<Spec>) => void;
  paths: string[];
}) {
  const t = useTranslation(),
    base: WaitSetting = {
      mode: spec.thinkMode ?? 'uniform',
      value: spec.thinkMs ?? 0,
      spread: spec.maxThinkMs ?? 0,
    },
    overrides = spec.thinkOverrides ?? {};
  return (
    <fieldset>
      <legend>{t('api.load.wait')}</legend>
      <Timing
        value={base}
        set={(s) => patch({ thinkMode: s.mode, thinkMs: s.value, maxThinkMs: s.spread })}
      />
      {Object.entries(overrides).map(([path, value]) => (
        <section key={path}>
          <strong>{path}</strong>
          <Timing
            value={value}
            set={(v) => patch({ thinkOverrides: { ...overrides, [path]: v } })}
          />
          <button
            onClick={() => {
              const next = { ...overrides };
              delete next[path];
              patch({ thinkOverrides: next });
            }}
          >
            {t('common.delete')}
          </button>
        </section>
      ))}
      <label>
        {t('api.load.override')}
        <select
          value=""
          onChange={(e) => patch({ thinkOverrides: { ...overrides, [e.target.value]: base } })}
        >
          <option value=""></option>
          {paths
            .filter((p) => !overrides[p])
            .map((p) => (
              <option key={p}>{p}</option>
            ))}
        </select>
      </label>
    </fieldset>
  );
}
