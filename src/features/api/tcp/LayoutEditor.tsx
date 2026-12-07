import { useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { blankField, type Field, type Layout } from './model';
import './layoutEditor.css';

function Fields({
  fields,
  set,
  level = 0,
}: {
  fields: Field[];
  set(fields: Field[]): void;
  level?: number;
}) {
  const t = useTranslation();
  // A final empty input is always ready. It joins the document on the first edit.
  const rows = [...fields, blankField()];
  function update(index: number, patch: Partial<Field>) {
    const next = [...fields];
    next[index] = { ...rows[index], ...patch };
    const candidate = next[index];
    if (
      !candidate.name &&
      !candidate.description &&
      !candidate.default &&
      candidate.kind === 'text' &&
      candidate.width === blankField().width
    )
      next.splice(index, 1);
    set(next);
  }
  function move(from: number, to: number) {
    const next = [...fields];
    [next[from], next[to]] = [next[to], next[from]];
    set(next);
  }
  return (
    <div className="tcp-layout-fields">
      {rows.map((field, i) => {
        const counts = fields.slice(0, i).filter((f) => f.kind === 'number' && f.name.trim());
        return (
          <div className="tcp-layout-field" key={i}>
            <div className="tcp-layout-row">
              <label>
                {t('common.name')}
                <input value={field.name} onChange={(e) => update(i, { name: e.target.value })} />
              </label>
              <label>
                {t('api.tcp.type')}
                <select
                  value={field.kind}
                  onChange={(e) => {
                    const kind = e.target.value as Field['kind'];
                    update(i, { kind, fields: kind === 'group' ? field.fields : [] });
                  }}
                >
                  {(['text', 'number', 'signed', 'binary', 'total', 'group'] as const)
                    .filter((v) => v !== 'group' || level < 8)
                    .map((k) => (
                      <option value={k} key={k}>
                        {t(`api.tcp.${k}`)}
                      </option>
                    ))}
                </select>
              </label>
              {field.kind === 'group' ? (
                <label className="tcp-repeat-count">
                  {t('api.tcp.countField')}
                  <select
                    value={field.countField ?? ''}
                    onChange={(e) => update(i, { countField: e.target.value })}
                  >
                    <option value="">{t('api.tcp.selectCount')}</option>
                    {field.countField && !counts.some((f) => f.name === field.countField) && (
                      <option disabled>{field.countField}</option>
                    )}
                    {counts.map((f, n) => (
                      <option key={n}>{f.name}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label>
                    {t('api.tcp.bytes')}
                    <input
                      type="number"
                      min={1}
                      value={field.width || ''}
                      onChange={(e) => update(i, { width: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    {t('api.tcp.default')}
                    <input
                      disabled={field.kind === 'total'}
                      value={field.default}
                      onChange={(e) => update(i, { default: e.target.value })}
                    />
                  </label>
                </>
              )}
              <label>
                {t('api.tcp.description')}
                <input
                  value={field.description}
                  onChange={(e) => update(i, { description: e.target.value })}
                />
              </label>
              {i < fields.length && (
                <div className="tcp-field-actions">
                  {fields.length > 1 && (
                    <>
                      <button
                        type="button"
                        disabled={i === 0}
                        title={t('api.tcp.moveUp')}
                        aria-label={t('api.tcp.moveUp')}
                        onClick={() => move(i, i - 1)}
                      >
                        <Icon name="up" size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={i === fields.length - 1}
                        title={t('api.tcp.moveDown')}
                        aria-label={t('api.tcp.moveDown')}
                        onClick={() => move(i, i + 1)}
                      >
                        <span className="tcp-field-down">
                          <Icon name="up" size={14} />
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    title={t('common.delete')}
                    aria-label={t('common.delete')}
                    onClick={() => set(fields.filter((_, n) => n !== i))}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              )}
            </div>
            {field.kind === 'group' && (
              <fieldset>
                <legend>{field.name || t('api.tcp.group')}</legend>
                {!counts.length && <p>{t('api.tcp.countHelp')}</p>}
                <Fields
                  fields={field.fields ?? []}
                  set={(children) => update(i, { fields: children })}
                  level={level + 1}
                />
              </fieldset>
            )}
          </div>
        );
      })}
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
  const t = useTranslation();
  const [name, setName] = useState('');
  const [revision, setRevision] = useState<string | null>(null);
  const [fields, setFields] = useState<Field[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      await call('api_tcp_layout_save', { root, name, revision, fields });
      done();
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      portal
      size="large"
      className="tcp-layout-editor"
      title={t('api.tcp.layouts')}
      close={close}
    >
      <div className="tcp-layout-heading">
        <label>
          {t('api.tcp.layout')}
          <select
            value={revision ? name : ''}
            onChange={(e) => {
              const layout = layouts.find((l) => l.name === e.target.value);
              setName(layout?.name ?? '');
              setRevision(layout?.revision ?? null);
              setFields(layout?.fields ?? []);
              setError('');
            }}
          >
            <option value="">{t('api.tcp.newLayout')}</option>
            {layouts.map((l) => (
              <option key={l.name}>{l.name}</option>
            ))}
          </select>
        </label>
        <label>
          {t('api.tcp.layoutName')}
          <input disabled={!!revision} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <h3>{t('api.tcp.fieldList')}</h3>
      <Fields fields={fields} set={setFields} />
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button onClick={close}>{t('common.cancel')}</button>
        <button
          className="primary"
          disabled={saving || !name.trim() || !fields.length}
          onClick={() => void save()}
        >
          {t('common.save')}
        </button>
      </div>
    </Dialog>
  );
}
