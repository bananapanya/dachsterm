import { useId, useRef, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { reorder, type Choice } from './model';

export function RunnerRequestList({
  items,
  selectedCount,
  setItems,
}: {
  items: Choice[];
  selectedCount: number;
  setItems: Dispatch<SetStateAction<Choice[]>>;
}) {
  const t = useTranslation();
  const id = useId();
  const dragging = useRef<string | null>(null);
  return (
    <section className="api-run-selection" aria-label={t('api.runner.requests')}>
      <div className="api-run-list-head">
        <label>
          <input
            type="checkbox"
            checked={items.length > 0 && selectedCount === items.length}
            ref={(input) => {
              if (input) input.indeterminate = selectedCount > 0 && selectedCount < items.length;
            }}
            disabled={!items.length}
            aria-label={t('api.runner.selectAll')}
            onChange={(e) => {
              const selected = e.currentTarget.checked;
              setItems((current) => current.map((item) => ({ ...item, selected })));
            }}
          />
          {t('api.runner.requests')}
        </label>
        <span>{t('api.runner.selected', { selected: selectedCount, total: items.length })}</span>
      </div>
      {items.length === 0 && <p>{t('api.runner.empty')}</p>}
      <ol className="api-run-list" aria-label={t('api.runner.order')}>
        {items.map((item, index) => (
          <li className="api-run-row" data-path={item.path} key={item.path}>
            <input
              type="checkbox"
              id={id + '-row-' + index}
              aria-label={item.name}
              checked={item.selected}
              onChange={() =>
                setItems((v) =>
                  v.map((i) => (i.path === item.path ? { ...i, selected: !i.selected } : i)),
                )
              }
            />
            <span
              className="api-run-drag"
              aria-hidden="true"
              title={t('api.runner.drag', { name: item.name })}
              onPointerDown={(e) => {
                dragging.current = item.path;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerCancel={() => (dragging.current = null)}
              onPointerUp={(e) => {
                const target = document
                  .elementFromPoint(e.clientX, e.clientY)
                  ?.closest<HTMLElement>('.api-run-row[data-path]')?.dataset.path;
                if (dragging.current && target) setItems((v) => reorder(v, item.path, target));
                dragging.current = null;
              }}
            >
              <span aria-hidden="true">⠿</span> {index + 1}
            </span>
            {item.method ? (
              <span className="api-method" data-method={item.method} title={item.method}>
                {item.method}
              </span>
            ) : (
              <span />
            )}
            <label className="api-run-name" title={item.path} htmlFor={id + '-row-' + index}>
              {item.name}
            </label>
            <div className="api-run-order-actions">
              <button
                disabled={index === 0}
                aria-label={t('api.runner.up', { name: item.name })}
                onClick={() => setItems((v) => reorder(v, item.path, v[index - 1].path))}
              >
                ↑
              </button>
              <button
                disabled={index + 1 === items.length}
                aria-label={t('api.runner.down', { name: item.name })}
                onClick={() => setItems((v) => reorder(v, item.path, v[index + 1].path))}
              >
                ↓
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
