import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { anchorBelow, isMenuKey, type MenuPoint } from '../../../components/ContextMenu';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { treeKey, typeAhead } from '../../../lib/treeNavigation';
import type { SidebarRow } from '../load/LoadList';
import { TreeNameEditor } from './TreeNameEditor';
import { onRequestFiled, rememberRequestFolder } from './requestFolder';
import { markFolder } from './requestFolderDrag';
import { canMeasure, measureTarget, dropMeasurement } from './requestMeasurement';
import {
  dropAction,
  parentOf,
  rowKey,
  type ApiRow,
  type DropPoint,
  type MoveAction,
} from './model';

type Gesture = { source: ApiRow; pointer: number; x: number; y: number; active: boolean };
type Props = {
  rows: SidebarRow[];
  activeKey: string | null;
  revision: string;
  visible: boolean;
  searching: boolean;
  toggle(row: ApiRow): void;
  activate(row: SidebarRow, preview?: boolean): void;
  rename(row: ApiRow): void;
  editingKey: string | null;
  finishRename(): void;
  saveName(row: ApiRow, name: string): Promise<void>;
  menu(row: SidebarRow, point: MenuPoint): void;
  move(root: string, target: string, action: MoveAction): void;
};

export function CollectionTreeView({
  rows,
  activeKey,
  revision,
  visible,
  searching,
  toggle,
  activate,
  menu,
  move,
  rename,
  editingKey,
  finishRename,
  saveName,
}: Props) {
  const t = useTranslation();
  const movableRows = useMemo(() => rows.filter((r) => !r.document), [rows]);
  const list = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [cursor, setCursor] = useState<{ key: string; revision: string } | null>(null);
  const select = (key: string) => setCursor({ key, revision });
  const focused = useRef(false);
  const candidate = cursor?.revision === revision ? cursor.key : activeKey;
  const stop = rows.find((row) => row.key === candidate)?.key ?? rows[0]?.key;
  const typed = useRef({ text: '', at: -Infinity });
  const gesture = useRef<Gesture | null>(null);
  const measureOver = useRef<HTMLElement | null>(null);
  const [over, setOver] = useState<DropPoint | null>(null);
  const ignoreClick = useRef(false);
  const filed = useRef<string | null>(null);
  const revealed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!activeKey) {
      revealed.current = null;
      return;
    }
    if (!visible || revealed.current === revision) return;
    const button = buttons.current.get(activeKey);
    if (button) {
      revealed.current = revision;
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [activeKey, visible, revision, rows]);
  useEffect(
    () =>
      onRequestFiled(({ root, path }) => {
        filed.current = rowKey(root, path);
      }),
    [],
  );
  useLayoutEffect(() => {
    const button = filed.current && buttons.current.get(filed.current);
    if (button) {
      filed.current = null;
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'nearest' });
    }
  }, [rows]);

  useLayoutEffect(() => {
    if (stop && focused.current && document.activeElement === document.body)
      buttons.current.get(stop)?.focus();
  }, [stop]);

  function pointAt(event: PointerEvent) {
    const element = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest('.api-tree-item')
      ?.querySelector<HTMLElement>('[data-api-row]');
    const row =
      element &&
      list.current?.contains(element) &&
      rows.find((r) => r.key === element.dataset.apiRow);
    if (!element || !row || row.document) return null;
    const rect = element.getBoundingClientRect();
    const y = (event.clientY - rect.top) / rect.height;
    const side =
      row.kind === 'collection' || (row.kind === 'folder' && y >= 0.25 && y <= 0.75)
        ? 'inside'
        : y < 0.5
          ? 'before'
          : 'after';
    return { row, side } satisfies DropPoint;
  }

  function endDrag() {
    gesture.current = null;
    measureOver.current = markFolder(measureOver.current, null);
    setOver(null);
  }

  return (
    <div
      role="tree"
      aria-label={t('api.collections')}
      className="api-tree"
      ref={list}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !list.current?.contains(event.relatedTarget))
          focused.current = false;
      }}
      onPointerMove={(event) => {
        const g = gesture.current;
        if (!g || g.pointer !== event.pointerId) return;
        if (!g.active && Math.hypot(event.clientX - g.x, event.clientY - g.y) < 5) return;
        g.active = true;
        ignoreClick.current = true;
        const measure = canMeasure(g.source) ? measureTarget(event.clientX, event.clientY) : null;
        measureOver.current = markFolder(measureOver.current, measure);
        const point = measure || searching ? null : pointAt(event);
        setOver(point && dropAction(g.source, point, movableRows) ? point : null);
        if (measure) return;
        const bounds = list.current!.getBoundingClientRect();
        if (event.clientY < bounds.top + 16) list.current!.scrollTop -= 16;
        else if (event.clientY > bounds.bottom - 16) list.current!.scrollTop += 16;
      }}
      onPointerUp={(event) => {
        const g = gesture.current;
        if (!g || g.pointer !== event.pointerId) return;
        endDrag();
        if (!g.active) return;
        const measure = canMeasure(g.source) ? measureTarget(event.clientX, event.clientY) : null;
        if (measure) {
          const { root, path, name, method } = g.source;
          dropMeasurement(measure, { root, path, name, method });
          return;
        }
        if (searching) return;
        const point = pointAt(event);
        const action = point && dropAction(g.source, point, movableRows);
        if (point && action) move(g.source.root, point.row.root, action);
      }}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      {rows.map((row, index) => {
        const directory = row.kind !== 'request';
        if (row.key === editingKey)
          return (
            <TreeNameEditor
              key={row.key}
              row={row}
              save={saveName}
              finish={(newKey) => {
                finishRename();
                if (newKey) {
                  select(newKey);
                  requestAnimationFrame(() => buttons.current.get(newKey)?.focus());
                }
              }}
            />
          );
        return (
          <div className="api-tree-item" key={row.key} role="none">
            <button
              type="button"
              role="treeitem"
              className="api-tree-row"
              data-api-row={row.key}
              data-request-folder={directory && !row.error ? true : undefined}
              data-drop={over?.row.key === row.key ? over.side : undefined}
              aria-level={row.depth + 1}
              aria-selected={row.key === activeKey}
              aria-expanded={directory ? row.expanded : undefined}
              aria-label={row.document?.name}
              aria-description={(row.document && row.method) || undefined}
              title={row.document ? row.name : row.error || row.path || row.root}
              tabIndex={row.key === stop ? 0 : -1}
              style={{ '--api-depth': row.depth } as CSSProperties}
              ref={(element) => {
                if (element) buttons.current.set(row.key, element);
                else buttons.current.delete(row.key);
              }}
              onFocus={() => {
                select(row.key);
                if (!row.error && !row.document)
                  rememberRequestFolder({
                    root: row.root,
                    parent: directory ? row.path : parentOf(row.path),
                  });
              }}
              onClick={() => {
                if (ignoreClick.current) {
                  ignoreClick.current = false;
                  return;
                }
                select(row.key);
                if (!directory && !row.error) activate(row, true);
                else if (directory && !searching) toggle(row);
              }}
              onDoubleClick={() => {
                if (!directory || row.error) activate(row);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.currentTarget.focus();
                menu(row, { x: event.clientX, y: event.clientY });
              }}
              onPointerDown={(event) => {
                ignoreClick.current = false;
                if (
                  row.document ||
                  event.button !== 0 ||
                  !event.isPrimary ||
                  (searching && !canMeasure(row)) ||
                  !row.path ||
                  row.error
                )
                  return;
                // Tauri reserves native drag/drop for files. Pointer capture works in both webviews.
                event.currentTarget.setPointerCapture(event.pointerId);
                gesture.current = {
                  source: row,
                  pointer: event.pointerId,
                  x: event.clientX,
                  y: event.clientY,
                  active: false,
                };
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'F2' && !row.document && !row.error) {
                  event.preventDefault();
                  rename(row);
                  return;
                }
                if (event.key === 'Escape' && gesture.current?.active) {
                  event.preventDefault();
                  endDrag();
                  return;
                }
                if (isMenuKey(event)) {
                  event.preventDefault();
                  menu(row, anchorBelow(event.currentTarget));
                  return;
                }
                if (event.key === 'Enter' && (!directory || row.error)) {
                  event.preventDefault();
                  activate(row);
                  return;
                }
                const typing = event.timeStamp - typed.current.at < 1000;
                const key = treeKey(event, typing);
                if (!key) return;
                event.preventDefault();
                let next: ApiRow | undefined;
                if (key.kind === 'move')
                  next =
                    rows[
                      { next: index + 1, previous: index - 1, first: 0, last: rows.length - 1 }[
                        key.to
                      ]
                    ];
                else if (key.kind === 'right') {
                  if (directory && !row.expanded) toggle(row);
                  else if (rows[index + 1]?.depth > row.depth) next = rows[index + 1];
                } else if (key.kind === 'left') {
                  if (row.expanded && !searching) toggle(row);
                  else if (row.path)
                    buttons.current
                      .get(rowKey(row.root, row.document ? '' : parentOf(row.path)))
                      ?.focus();
                } else {
                  const labels = rows.map((r) => r.name);
                  let text = (typing ? typed.current.text : '') + key.text;
                  let found = typeAhead(labels, index, text);
                  if (found < 0 && text !== key.text)
                    found = typeAhead(labels, index, (text = key.text));
                  typed.current = { text, at: event.timeStamp };
                  next = rows[found];
                }
                if (next) buttons.current.get(next.key)?.focus();
              }}
            >
              {row.document ? (
                <span className="api-method api-document-kind" data-method={row.method}>
                  <Icon name={row.document.kind === 'mock' ? 'server' : 'activity'} size={12} />
                  {row.method}
                </span>
              ) : directory ? (
                <>
                  <span className="api-chevron" data-expanded={row.expanded}>
                    <Icon name="chevron" size={12} />
                  </span>
                  <Icon name="folder" size={15} />
                </>
              ) : (
                <span className="api-method" data-method={row.method}>
                  {row.method || <Icon name="file" size={14} />}
                </span>
              )}
              <span className="api-row-name">{row.name}</span>
              {row.document?.live && (
                <small className="api-document-live">
                  :{row.document.live.port} ·{' '}
                  {t('api.mock.ready', { count: row.document.live.count })}
                </small>
              )}
              {row.specRemoved && <small>{t('api.exchange.missing')}</small>}
              {row.error && (
                <span className="api-row-error" aria-label={t('api.invalid')}>
                  !
                </span>
              )}
            </button>
            {(directory || row.document) && (
              <button
                type="button"
                className="api-tree-menu"
                aria-label={t('api.rowActions', { name: row.name })}
                title={t('api.rowActions', { name: row.name })}
                aria-haspopup="menu"
                tabIndex={row.key === stop ? 0 : -1}
                onFocus={() => select(row.key)}
                onClick={(event) => menu(row, anchorBelow(event.currentTarget))}
              >
                <Icon name="more" size={15} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
