import { useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { blankField, type Field, type Layout } from './model';
function Fields({
  fields,
  set,
  level = 0,
}: {
  fields: Field[];
  set(v: Field[]): void;
  level?: number;
}) {
  const t = useTranslation(),
    patch = (i: number, v: Partial<Field>) =>
      set(fields.map((f, n) => (i === n ? { ...f, ...v } : f)));
  return (
    <div>
      {fields.map((f, i) => (
        <div key={i}>
          <div className="tcp-settings">
            <label>
              {t('common.name')}
              <input value={f.name} onChange={(e) => patch(i, { name: e.target.value })} />
            </label>
            <label>
              {t('api.tcp.type')}
              <select
                value={f.kind}
                onChange={(e) => patch(i, { kind: e.target.value as Field['kind'], fields: [] })}
              >
                {(['text', 'number', 'signed', 'binary', 'total', 'group'] as const).map((k) => (
                  <option value={k} key={k}>
                    {t(`api.tcp.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            {f.kind === 'group' ? (
              <label>
                {t('api.tcp.countField')}
                <input
                  value={f.countField ?? ''}
                  onChange={(e) => patch(i, { countField: e.target.value })}
                />
              </label>
            ) : (
              <>
                <label>
                  {t('api.tcp.bytes')}
                  <input
                    type="number"
                    min={1}
                    value={f.width}
                    onChange={(e) => patch(i, { width: e.target.valueAsNumber })}
                  />
                </label>
                <label>
                  {t('api.tcp.default')}
                  <input
                    value={f.default}
                    onChange={(e) => patch(i, { default: e.target.value })}
                  />
                </label>
              </>
            )}
            <label>
              {t('api.tcp.description')}
              <input
                value={f.description}
                onChange={(e) => patch(i, { description: e.target.value })}
              />
            </label>
            <button onClick={() => set(fields.filter((_, n) => n !== i))}>
              {t('common.delete')}
            </button>
          </div>
          {f.kind === 'group' && level < 8 && (
            <fieldset>
              <legend>{f.name || t('api.tcp.group')}</legend>
              <Fields
                fields={f.fields ?? []}
                set={(v) => patch(i, { fields: v })}
                level={level + 1}
              />
            </fieldset>
          )}
        </div>
      ))}
      <button onClick={() => set([...fields, blankField()])}>{t('api.tcp.addField')}</button>
    </div>
  );
}
export function LayoutEditor({
  root,
  layouts,
  close,
  done,
}: {
  root: string;
  layouts: Layout[];
  close(): void;
  done(): void;
}) {
  const t = useTranslation(),
    [name, setName] = useState(''),
    [revision, setRevision] = useState<string | null>(null),
    [fields, set] = useState<Field[]>([blankField()]),
    [error, fail] = useState(''),
    [saving, busy] = useState(false);
  async function save() {
    if (saving) return;
    busy(true);
    try {
      await call('api_tcp_layout_save', { root, name, revision, fields });
      done();
      close();
    } catch (e) {
      fail(errorText(e));
    } finally {
      busy(false);
    }
  }
  return (
    <Dialog portal className="tcp-layout-editor" title={t('api.tcp.layouts')} close={close}>
      <label>
        {t('api.tcp.layout')}
        <select
          value={revision ? name : ''}
          onChange={(e) => {
            const l = layouts.find((l) => l.name === e.target.value);
            setName(l?.name ?? '');
            setRevision(l?.revision ?? null);
            set(l?.fields ?? [blankField()]);
          }}
        >
          <option value="">{t('api.tcp.newLayout')}</option>
          {layouts.map((l) => (
            <option key={l.name}>{l.name}</option>
          ))}
        </select>
      </label>
      <label>
        {t('common.name')}
        <input disabled={!!revision} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <Fields fields={fields} set={set} />
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button onClick={close}>{t('common.cancel')}</button>
        <button className="primary" disabled={saving || !name.trim()} onClick={() => void save()}>
          {t('common.save')}
        </button>
      </div>
    </Dialog>
  );
}
