import { useId, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText, UserError } from '../../../lib/ipc';
import { privateField, type Row } from './model';

export function CollectionFile({
  root,
  value,
  onChange,
}: {
  root: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslation();
  const [problem, setProblem] = useState('');
  async function pick() {
    try {
      const path = await call<string | null>('local_file_pick');
      if (!path) return;
      const normalize = (s: string) =>
        s
          .replace(/^\\\\\?\\UNC\\/i, '//')
          .replace(/^\\\\\?\\/, '')
          .replace(/\\/g, '/');
      const file = normalize(path),
        prefix = normalize(root).replace(/\/$/, '') + '/';
      const fold = (s: string) => (/^(?:[A-Za-z]:\/|\/\/)/.test(file) ? s.toLowerCase() : s);
      if (!fold(file).startsWith(fold(prefix))) throw new UserError(t('api.request.outside'));
      onChange(file.slice(prefix.length));
      setProblem('');
    } catch (e) {
      setProblem(errorText(e));
    }
  }
  return (
    <span className="api-file-field">
      <input
        aria-label={t('api.request.filePath')}
        placeholder={t('api.request.filePath')}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setProblem('');
        }}
      />
      <button
        title={t('api.request.chooseFile')}
        aria-label={t('api.request.chooseFile')}
        onClick={() => void pick()}
      >
        <Icon name="folder" size={16} />
      </button>
      {problem && <span role="alert">{problem}</span>}
    </span>
  );
}

const headerSuggestions = [
  'Accept',
  'Authorization',
  'Cache-Control',
  'Content-Type',
  'Cookie',
  'Host',
  'Origin',
  'Referer',
  'User-Agent',
];
const mimeSuggestions = [
  'application/json',
  'application/xml',
  'application/x-www-form-urlencoded',
  'application/octet-stream',
  'text/plain',
  'text/html',
];

export function RequestRows({
  rows,
  change,
  kind,
  root,
}: {
  rows: Row[];
  change: (rows: Row[]) => void;
  kind: 'headers' | 'params' | 'form' | 'multipart' | 'variables';
  root: string;
}) {
  const t = useTranslation();
  const id = useId();
  const header = kind === 'headers',
    multipart = kind === 'multipart';
  function patch(index: number, fields: Partial<Row>) {
    change(rows.map((r, i) => (i === index ? { ...r, ...fields } : r)));
  }
  return (
    <div className="api-entry-rows">
      {header && (
        <>
          <datalist id={id + '-headers'}>
            {headerSuggestions.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </datalist>
          <datalist id={id + '-mime'}>
            {mimeSuggestions.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </datalist>
        </>
      )}
      {rows.map((row, i) => (
        <div className="api-entry-row" key={i}>
          <input
            type="checkbox"
            aria-label={t('api.request.enableRow', { row: i + 1 })}
            checked={row.enabled !== false}
            onChange={(e) => patch(i, { enabled: e.target.checked })}
          />
          <input
            aria-label={t('api.request.rowName', { row: i + 1 })}
            placeholder={t('common.name')}
            list={header ? id + '-headers' : undefined}
            value={row.name}
            onChange={(e) => patch(i, { name: e.target.value })}
          />
          {multipart && (
            <select
              aria-label={t('api.request.partType')}
              value={row.file === undefined ? 'text' : 'file'}
              onChange={(e) => patch(i, { file: e.target.value === 'file' ? '' : undefined })}
            >
              <option value="text">{t('api.request.text')}</option>
              <option value="file">{t('api.request.file')}</option>
            </select>
          )}
          {multipart && row.file !== undefined ? (
            <CollectionFile root={root} value={row.file} onChange={(file) => patch(i, { file })} />
          ) : (
            <input
              aria-label={t('api.request.rowValue', { row: i + 1 })}
              type={privateField(row.name) ? 'password' : 'text'}
              autoComplete="off"
              placeholder={t('api.request.value')}
              list={header && row.name.toLowerCase() === 'content-type' ? id + '-mime' : undefined}
              value={row.value}
              onChange={(e) => patch(i, { value: e.target.value })}
            />
          )}
          {(header || kind === 'params' || kind === 'variables') && (
            <input
              aria-label={t('api.request.rowDescription', { row: i + 1 })}
              placeholder={t('api.request.description')}
              value={row.description ?? ''}
              onChange={(e) => patch(i, { description: e.target.value })}
            />
          )}
          <button
            className="api-row-remove"
            aria-label={t('api.request.removeRow', { row: i + 1 })}
            title={t('common.delete')}
            onClick={() => change(rows.filter((_, j) => j !== i))}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      <button className="api-add-row" onClick={() => change([...rows, { name: '', value: '' }])}>
        <Icon name="plus" size={14} />
        {t('api.request.addRow')}
      </button>
    </div>
  );
}
