import { useEffect, useState } from 'react';
import { errorText } from '../../../lib/ipc';
import type { OpenApiRequest } from '../collections/model';
import { query, savedEvent } from './model';
export function LoadList({ root, open }: { root: string; open: OpenApiRequest }) {
  const [items, setItems] = useState<string[]>([]),
    [error, fail] = useState('');
  useEffect(() => {
    let active = true,
      seq = 0;
    const read = async () => {
      const id = ++seq;
      try {
        const v = await query<string[]>(root, 'list');
        if (active && seq === id) {
          setItems(v);
          fail('');
        }
      } catch (e) {
        if (active && seq === id) fail(errorText(e));
      }
    };
    void read();
    window.addEventListener(savedEvent, read);
    window.addEventListener('focus', read);
    return () => {
      active = false;
      window.removeEventListener(savedEvent, read);
      window.removeEventListener('focus', read);
    };
  }, [root]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {items.map((name) => (
        <button
          key={name}
          title={root}
          onClick={() => open({ root, path: name, name, method: 'Load', documentKind: 'load' })}
        >
          ▥ {name}
        </button>
      ))}
    </>
  );
}
