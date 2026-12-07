import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText, UserError } from '../../../lib/ipc';
import { privateField, type Row } from './model';
import { bulkText, parseBulkRows } from './bulkRows';
import { useEditableRows } from './useEditableRows';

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
  automatic = [],
  inherited = [],
  rowKey,
}: {
  rows: Row[];
  change: (rows: Row[]) => void;
  kind: 'headers' | 'params' | 'form' | 'multipart' | 'variables';
  root: string;
  automatic?: Row[];
  inherited?: Row[];
  rowKey?: string;
}) {
  const t = useTranslation();
  const id = useId();
  const [showAutomatic, setShowAutomatic] = useState(false);
  const header = kind === 'headers';
  const multipart = kind === 'multipart';
  const bulk = header || kind === 'params';
  const descriptions = bulk || kind === 'variables';
  const inline = useEditableRows<Row, Row>(
    rows,
    { name: '', value: '' },
    (row): row is Row =>
      kind === 'variables' ? !!row.name.trim() : row.name !== '' && (!multipart || row.file !== ''),
    change,
    rowKey,
  );
  const editable = bulk ? [...rows, { name: '', value: '' }] : inline.rows;
  const [draft, setDraft] = useState<string | null>(null);
  const [invalidLine, setInvalidLine] = useState<number | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const bulkButton = useRef<HTMLButtonElement>(null);
  const editing = draft !== null && bulk;
  useEffect(() => {
    if (editing) textarea.current?.focus();
  }, [editing]);
  function closeBulk() {
    setDraft(null);
    setInvalidLine(null);
    requestAnimationFrame(() => bulkButton.current?.focus());
  }
  function applyBulk() {
    if (draft === null) return;
    const result = parseBulkRows(draft, rows, header);
    if ('line' in result) {
      setInvalidLine(result.line);
      textarea.current?.focus();
      return;
    }
    if (draft !== bulkText(rows)) change(result.rows);
    closeBulk();
  }
  function patch(index: number, fields: Partial<Row>) {
    if (!bulk) inline.edit(index, fields);
    else if (index === rows.length) change([...rows, { name: '', value: '', ...fields }]);
    else change(rows.map((r, i) => (i === index ? { ...r, ...fields } : r)));
  }
  function readOnlyRows(values: Row[], source: 'inherited' | 'automatic') {
    return values.map((h, i) => (
      <tr className="api-derived-header" key={source + i}>
        <td aria-hidden="true">
          <Icon name="lock" size={12} />
        </td>
        <th scope="row">{h.name}</th>
        <td>{privateField(h.name) ? '••••' : h.value}</td>
        <td colSpan={2}>
          {t(source === 'inherited' ? 'api.request.inherited' : 'api.request.automatic')}
        </td>
      </tr>
    ));
  }
  return (
    <div className="api-entry-rows" data-kind={kind}>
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
      {bulk && !editing && (
        <div className="api-entry-toolbar">
          {automatic.length > 0 && (
            <button
              type="button"
              className="api-auto-headers"
              aria-expanded={showAutomatic}
              aria-controls={id + '-automatic'}
              onClick={() => setShowAutomatic(!showAutomatic)}
            >
              <span aria-hidden="true">{showAutomatic ? '▾' : '▸'}</span>
              {t('api.request.automaticHeaders', { count: automatic.length })}
            </button>
          )}
          <button
            type="button"
            className="api-bulk-button"
            ref={bulkButton}
            onClick={() => {
              setDraft(bulkText(rows));
              setInvalidLine(null);
            }}
          >
            {t('api.request.bulkEdit')}
          </button>
        </div>
      )}
      {editing && (
        <div className="api-bulk-editor">
          <label htmlFor={id + '-bulk'}>{t('api.request.bulkEdit')}</label>
          <p id={id + '-bulk-help'}>{t('api.request.bulkHelp')}</p>
          <textarea
            id={id + '-bulk'}
            ref={textarea}
            spellCheck={false}
            value={draft}
            aria-describedby={id + '-bulk-help'}
            aria-invalid={invalidLine !== null}
            aria-errormessage={invalidLine !== null ? id + '-bulk-error' : undefined}
            onChange={(e) => {
              setDraft(e.target.value);
              setInvalidLine(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                closeBulk();
              }
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                applyBulk();
              }
            }}
          />
          {invalidLine !== null && (
            <p role="alert" id={id + '-bulk-error'}>
              {t('api.request.bulkInvalid', { line: invalidLine })}
            </p>
          )}
          <div className="api-bulk-actions">
            <button type="button" onClick={closeBulk}>
              {t('common.cancel')}
            </button>
            <button type="button" className="primary" onClick={applyBulk}>
              {t('api.request.bulkApply')}
            </button>
          </div>
        </div>
      )}
      <table hidden={editing} className="api-entry-table" aria-label={t(`api.request.${kind}`)}>
        <colgroup>
          <col className="api-entry-check-col" />
          <col className="api-entry-key-col" />
          {multipart && <col className="api-entry-type-col" />}
          <col />
          {descriptions && <col className="api-entry-description-col" />}
          <col className="api-entry-remove-col" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">{t('api.request.enabled')}</span>
            </th>
            <th scope="col">{t('api.request.key')}</th>
            {multipart && <th scope="col">{t('api.request.partType')}</th>}
            <th scope="col">{t('api.request.value')}</th>
            {descriptions && <th scope="col">{t('api.request.description')}</th>}
            <th scope="col">
              <span className="sr-only">{t('common.delete')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {editable.map((row, i) => {
            const draft = bulk ? i === rows.length : inline.isBlank(i);
            return (
              <tr key={i} className="api-entry-row" data-disabled={row.enabled === false}>
                <td>
                  {!draft && (
                    <input
                      type="checkbox"
                      aria-label={t('api.request.enableRow', { row: i + 1 })}
                      checked={row.enabled !== false}
                      onChange={(e) => patch(i, { enabled: e.target.checked })}
                    />
                  )}
                </td>
                <td>
                  <input
                    aria-label={t('api.request.rowName', { row: i + 1 })}
                    placeholder={t('api.request.key')}
                    list={header ? id + '-headers' : undefined}
                    value={row.name}
                    onChange={(e) => patch(i, { name: e.target.value })}
                  />
                </td>
                {multipart && (
                  <td>
                    <select
                      aria-label={t('api.request.partType')}
                      value={row.file === undefined ? 'text' : 'file'}
                      onChange={(e) =>
                        patch(i, { file: e.target.value === 'file' ? '' : undefined })
                      }
                    >
                      <option value="text">{t('api.request.text')}</option>
                      <option value="file">{t('api.request.file')}</option>
                    </select>
                  </td>
                )}
                <td>
                  {multipart && row.file !== undefined ? (
                    <CollectionFile
                      root={root}
                      value={row.file}
                      onChange={(file) => patch(i, { file })}
                    />
                  ) : (
                    <input
                      aria-label={t('api.request.rowValue', { row: i + 1 })}
                      type={privateField(row.name) ? 'password' : 'text'}
                      autoComplete="off"
                      placeholder={t('api.request.value')}
                      list={
                        header && row.name.toLowerCase() === 'content-type'
                          ? id + '-mime'
                          : undefined
                      }
                      value={row.value}
                      onChange={(e) => patch(i, { value: e.target.value })}
                    />
                  )}
                </td>
                {descriptions && (
                  <td>
                    <input
                      aria-label={t('api.request.rowDescription', { row: i + 1 })}
                      placeholder={t('api.request.description')}
                      value={row.description ?? ''}
                      onChange={(e) => patch(i, { description: e.target.value })}
                    />
                  </td>
                )}
                <td>
                  {!draft && (
                    <button
                      type="button"
                      className="api-row-remove"
                      aria-label={t('api.request.removeRow', { row: i + 1 })}
                      title={t('common.delete')}
                      onClick={() =>
                        bulk ? change(rows.filter((_, j) => j !== i)) : inline.remove(i)
                      }
                    >
                      <Icon name="close" size={13} />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
          {readOnlyRows(inherited, 'inherited')}
        </tbody>
        {header && (
          <tbody hidden={!showAutomatic} id={id + '-automatic'}>
            {readOnlyRows(automatic, 'automatic')}
          </tbody>
        )}
      </table>
    </div>
  );
}
