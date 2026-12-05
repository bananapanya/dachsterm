import { useState } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuItem,
  type MenuPoint,
} from '../components/ContextMenu';
import { Icon, type IconName } from '../components/Icon';

/** A row the connection tree keeps to go back somewhere in one click. */
export type ShortcutRow = {
  key: string;
  icon: IconName;
  title: string;
  detail: string;
  /** A short word after the detail, such as the program it starts. */
  badge?: string;
  /** A highlighted note after the badge, such as that it is open now. */
  note?: string;
  /** The tooltip. */
  hint: string;
  go(): void;
  menuLabel: string;
  items(): MenuItem[];
  /** The ✕ beside the row: its accessible name and what it does. */
  removeLabel: string;
  removeTitle: string;
  remove(): void;
};

/**
 * Shortcut rows: one click goes, the right-click menu (also Shift+F10 and the menu key) holds the
 * rest, and the ✕ that shows on hover or focus only takes the row off the list.
 */
export function ShortcutRows({ label, rows }: { label: string; rows: readonly ShortcutRow[] }) {
  const [menu, setMenu] = useState<{ at: MenuPoint; row: ShortcutRow } | null>(null);
  return (
    <>
      <ul className="tree-shortcuts" aria-label={label}>
        {rows.map((row) => (
          <li key={row.key} className="tree-shortcut">
            <button
              className="tree-shortcut-target"
              onClick={row.go}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ at: { x: e.clientX, y: e.clientY }, row });
              }}
              onKeyDown={(e) => {
                if (!isMenuKey(e)) return;
                e.preventDefault();
                setMenu({ at: anchorBelow(e.currentTarget), row });
              }}
              title={row.hint}
            >
              <Icon name={row.icon} size={14} />
              <strong>{row.title}</strong>
              <span className="row-detail">{row.detail}</span>
              {row.badge && <small className="tree-shortcut-badge">{row.badge}</small>}
              {row.note && <small className="tree-shortcut-note">{row.note}</small>}
            </button>
            <button
              className="tree-shortcut-remove"
              aria-label={row.removeLabel}
              title={row.removeTitle}
              onClick={row.remove}
            >
              <Icon name="close" size={12} />
            </button>
          </li>
        ))}
      </ul>
      {menu && (
        <ContextMenu
          label={menu.row.menuLabel}
          at={menu.at}
          items={menu.row.items()}
          close={() => setMenu(null)}
        />
      )}
    </>
  );
}
