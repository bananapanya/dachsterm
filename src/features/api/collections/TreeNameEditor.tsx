import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { errorText } from '../../../lib/ipc';
import { changedItemPath, rowKey, type ApiRow } from './model';

export function TreeNameEditor({
  row,
  save,
  finish,
}: {
  row: ApiRow;
  save(row: ApiRow, name: string): Promise<void>;
  finish(focusKey?: string): void;
}) {
  const t = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const saving = useRef(false);
  const [name, setName] = useState(row.name);
  const [problem, setProblem] = useState('');
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  async function commit(restoreFocus: boolean) {
    const value = name.trim();
    if (saving.current) return;
    if (!value) {
      if (!restoreFocus) finish();
      return;
    }
    if (value === row.name) return finish(restoreFocus ? row.key : undefined);
    saving.current = true;
    try {
      await save(row, value);
      const path =
        row.kind === 'collection'
          ? ''
          : changedItemPath({ kind: 'rename', path: row.path, name: value }, row.kind)!;
      finish(restoreFocus ? rowKey(row.root, path) : undefined);
    } catch (error) {
      setProblem(errorText(error));
      input.current?.focus();
    } finally {
      saving.current = false;
    }
  }
  return (
    <div
      role="treeitem"
      aria-label={row.name}
      aria-level={row.depth + 1}
      className="api-tree-edit"
      style={{ '--api-depth': row.depth } as CSSProperties}
    >
      <Icon name={row.kind === 'request' ? 'file' : 'folder'} size={15} />
      <input
        ref={input}
        value={name}
        aria-label={t('api.rename')}
        onChange={(e) => {
          setName(e.target.value);
          setProblem('');
        }}
        onBlur={() => {
          void commit(false);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            void commit(true);
          }
          if (e.key === 'Escape' && !saving.current) {
            e.preventDefault();
            finish(row.key);
          }
        }}
      />
      {problem && <small role="alert">{problem}</small>}
    </div>
  );
}
