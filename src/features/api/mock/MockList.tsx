import { useEffect, useState } from 'react';
import { call, errorText } from '../../../lib/ipc';
import type { OpenApiRequest } from '../collections/model';
import { mockChanged } from './model';
type Item = { name: string; live: { port: number; count: number } | null };
export function MockList({ root, open }: { root: string; open: OpenApiRequest }) {
  const [items, setItems] = useState<Item[]>([]),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true,
      again = false,
      busy = false,
      timer: ReturnType<typeof setTimeout>;
    async function read() {
      if (busy) {
        again = true;
        return;
      }
      clearTimeout(timer);
      busy = true;
      try {
        const next = await call<Item[]>('api_mock_list', { root });
        if (active) {
          setItems(next);
          setError('');
          if (next.some((i) => i.live)) timer = setTimeout(read, 1500);
        }
      } catch (e) {
        if (active) setError(errorText(e));
      } finally {
        busy = false;
        if (active && again) {
          again = false;
          void read();
        }
      }
    }
    void read();
    window.addEventListener(mockChanged, read);
    window.addEventListener('focus', read);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener(mockChanged, read);
      window.removeEventListener('focus', read);
    };
  }, [root]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {items.map(({ name, live }) => (
        <button
          key={name}
          title={root}
          onClick={() => open({ root, path: name, name, method: 'Mock', documentKind: 'mock' })}
        >
          {name}
          {live && ` · :${live.port} · ${live.count}`}
        </button>
      ))}
    </>
  );
}
