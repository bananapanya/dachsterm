import { useRef, useState, type ReactNode } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuItem,
  type MenuPoint,
} from '../../../components/ContextMenu';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';

/** A list whose order matters: routes of a service and responses of a route. */
export function OrderedRows({
  label,
  rows,
  selected,
  locked,
  lockSelection = false,
  choose,
  move,
  duplicate,
  remove,
}: {
  label: string;
  rows: { name: string; content: ReactNode }[];
  selected: number;
  locked: boolean;
  lockSelection?: boolean;
  choose: (index: number) => void;
  move: (from: number, to: number) => void;
  duplicate: (index: number) => void;
  remove: (index: number) => void;
}) {
  const t = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  const [menu, setMenu] = useState<{ at: MenuPoint; index: number } | null>(null);
  const shift = (from: number, to: number) => {
    if (from !== to && to >= 0 && to < rows.length) move(from, to);
  };
  const actions = (index: number): MenuItem[] => [
    { label: t('api.duplicate'), run: () => duplicate(index) },
    {
      label: t('api.mock.moveUp'),
      shortcut: 'Alt+↑',
      disabled: index === 0,
      run: () => shift(index, index - 1),
    },
    {
      label: t('api.mock.moveDown'),
      shortcut: 'Alt+↓',
      disabled: index === rows.length - 1,
      run: () => shift(index, index + 1),
    },
    {
      label: t('common.delete'),
      shortcut: 'Delete',
      separated: true,
      danger: true,
      run: () => remove(index),
    },
  ];
  const focusRow = (index: number) =>
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-row="${index}"] > .api-mock-row`)?.focus(),
    );
  return (
    <>
      <ul ref={list} className="api-mock-rows" aria-label={label}>
        {rows.map((row, index) => (
          <li
            key={index}
            data-row={index}
            onContextMenu={(event) => {
              event.preventDefault();
              if (!locked) setMenu({ at: { x: event.clientX, y: event.clientY }, index });
            }}
          >
            {rows.length > 1 && !locked && (
              <span
                className="api-mock-drag"
                aria-hidden="true"
                onPointerDown={(event) => {
                  if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerUp={(event) => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                  const target = document
                    .elementFromPoint(event.clientX, event.clientY)
                    ?.closest<HTMLElement>('[data-row]');
                  if (target && list.current?.contains(target))
                    shift(index, Number(target.dataset.row));
                }}
              >
                ⠿
              </span>
            )}
            <button
              type="button"
              className="api-mock-row"
              aria-pressed={selected === index}
              disabled={lockSelection}
              onClick={() => choose(index)}
              onKeyDown={(event) => {
                if (locked) return;
                if (isMenuKey(event)) {
                  event.preventDefault();
                  setMenu({ at: anchorBelow(event.currentTarget), index });
                } else if (event.key === 'Delete') {
                  event.preventDefault();
                  remove(index);
                } else if (event.altKey && /^Arrow(Up|Down)$/.test(event.key)) {
                  event.preventDefault();
                  const to = index + (event.key === 'ArrowUp' ? -1 : 1);
                  if (to < 0 || to >= rows.length) return;
                  shift(index, to);
                  focusRow(to);
                }
              }}
            >
              {row.content}
            </button>
            <button
              type="button"
              className="api-mock-icon"
              aria-label={t('api.mock.rowMenu', { name: row.name })}
              aria-haspopup="menu"
              disabled={locked}
              onClick={(event) => setMenu({ at: anchorBelow(event.currentTarget), index })}
            >
              <Icon name="more" size={15} />
            </button>
          </li>
        ))}
      </ul>
      {menu && (
        <ContextMenu
          at={menu.at}
          items={actions(menu.index)}
          label={label}
          close={() => setMenu(null)}
        />
      )}
    </>
  );
}
