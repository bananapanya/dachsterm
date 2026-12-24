import type { RequestData } from '../request/model';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorText } from '../../../lib/ipc';
import type { Source } from '../../../lib/sourceLink';
import type { Config, Entry, Mode, Page } from './model';

export function useTcp() {
  const current = useRef<string | null>(null);
  const [id, setId] = useState<string | null>(null),
    [status, setStatus] = useState<Page | null>(null),
    [items, setItems] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const close = useCallback(() => {
    const old = current.current;
    current.current = null;
    setId(null);
    setStatus((old) => (old ? { ...old, state: 'closed' } : null));
    if (old) void call('api_tcp_close', { id: old }).catch((e) => setError(errorText(e)));
  }, []);
  useEffect(
    () => () => {
      const old = current.current;
      current.current = null;
      if (old)
        void call('api_tcp_close', { id: old }).catch(() => {
          /* The application may already be closing. */
        });
    },
    [],
  );
  useEffect(() => {
    if (!id) return;
    const frameSizes = new WeakMap<Entry, number>();
    const encoder = new TextEncoder();
    let stopped = false,
      timer: ReturnType<typeof setTimeout>,
      after = 0;
    async function poll() {
      try {
        const page = await call<Page>('api_tcp_poll', { id, after });
        if (stopped || current.current !== id) return;
        // The same status again, five times a second, would draw every message received so far.
        setStatus((old) =>
          old && old.state === page.state && old.error === page.error && old.port === page.port
            ? old
            : page,
        );
        if (page.items.length) {
          after = page.items.at(-1)!.seq;
          // Include decoded fields and check evidence in the same history budget as wire data.
          for (const entry of page.items)
            frameSizes.set(entry, encoder.encode(JSON.stringify(entry)).length);
          setItems((old) => {
            const next = old.concat(page.items).slice(-10000);
            let bytes = 0,
              from = next.length;
            while (from > 0) {
              const item = next[from - 1];
              bytes += frameSizes.get(item) ?? 0;
              if (bytes > 16 * 1024 * 1024) break;
              from--;
            }
            return next.slice(from);
          });
        }
        if (page.state === 'closed' && !page.items.length) {
          if (page.error) setError(page.error);
          close();
          return;
        }
        timer = setTimeout(() => void poll(), page.items.length >= 128 ? 0 : 200);
      } catch (e) {
        if (!stopped && current.current === id) {
          setError(errorText(e));
          close();
        }
      }
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, close]);
  async function open(
    root: string,
    path: string,
    environment: string,
    config: Config,
    source: Source,
    listener: boolean,
    context: Pick<RequestData, 'variables' | 'preRequest' | 'extract'>,
  ) {
    if (current.current) return;
    const token = crypto.randomUUID();
    current.current = token;
    setItems([]);
    setError('');
    setStatus({ state: 'connecting', error: null, port: 0, items: [] });
    try {
      await call('api_tcp_open', {
        id: token,
        root,
        path,
        environment,
        config,
        source,
        listener,
        context,
      });
      if (current.current === token) setId(token);
      else await call('api_tcp_close', { id: token });
    } catch (e) {
      if (current.current === token) {
        current.current = null;
        setError(errorText(e));
        setStatus(null);
      }
    }
  }
  async function write(mode: Mode, value: unknown, checks: unknown = []) {
    if (!id) return;
    try {
      await call('api_tcp_write', { id, mode, value, checks });
    } catch (e) {
      setError(errorText(e));
    }
  }
  return {
    open,
    close,
    write,
    live: !!status && status.state !== 'closed',
    status,
    items,
    error,
    setError,
  };
}
