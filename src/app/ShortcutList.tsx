import { shortcutRows } from './actionCatalog';

export function ShortcutList() {
  return (
    <dl className="shortcut-list">
      {shortcutRows().map(({ title, keys }) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>
            <kbd>{keys}</kbd>
          </dd>
        </div>
      ))}
    </dl>
  );
}
