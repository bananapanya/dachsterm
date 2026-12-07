import { useId } from 'react';
import { shortcutGroups } from './shortcutGroups';
import './shortcutList.css';

export function ShortcutList() {
  const id = useId();
  return shortcutGroups().map(({ title, rows }, at) => (
    <section key={title} className="shortcut-group" aria-labelledby={`${id}-${at}`}>
      <h3 id={`${id}-${at}`}>{title}</h3>
      <dl className="shortcut-list">
        {rows.map((row) => (
          <div key={row.title}>
            <dt>{row.title}</dt>
            <dd>
              <kbd>{row.keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  ));
}
