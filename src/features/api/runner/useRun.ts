import { Channel } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { tr } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { Source } from '../../../lib/sourceLink';
import { checked, wireRequest, type Snapshot } from '../request/model';
import { cellId, type Failure, type Message, type Result, type Summary } from './model';

type Options = {
  environment: string;
  source: Source;
  repeats: number;
  delayMs: number;
  failure: Failure;
  keepCookies: boolean;
  productionConfirmed: boolean;
  rows: Record<string, string>[];
};
type Ticket = { id: string; stopped: boolean; started: boolean };
function cancel(ticket: Ticket) {
  ticket.stopped = true;
  if (ticket.started) void call('api_send_cancel', { id: ticket.id }).catch(() => {});
}
export function useRun(root: string) {
  const ticket = useRef<Ticket | null>(null),
    revision = useRef(0);
  const [details, setDetails] = useState<ReadonlyMap<string, Message>>(new Map());
  const [result, setResult] = useState<Result | null>(null),
    [history, setHistory] = useState<Summary[]>([]),
    [running, setRunning] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const invalidate = () => {
      revision.current++;
    };
    void call<Summary[]>('api_runner_results', { root }).then(
      (v) => {
        if (alive) setHistory(v);
      },
      (e) => {
        if (alive) setError(errorText(e));
      },
    );
    return () => {
      alive = false;
      invalidate();
      if (ticket.current) cancel(ticket.current);
      ticket.current = null;
    };
  }, [root]);
  async function open(id: string) {
    if (!id || ticket.current) return;
    const gen = ++revision.current;
    try {
      const saved = await call<Result>('api_runner_result', { root, id });
      if (revision.current === gen) {
        setDetails(new Map());
        setResult(saved);
        setError('');
      }
    } catch (e) {
      if (revision.current === gen) setError(errorText(e));
    }
  }
  async function run(paths: string[], options: Options) {
    if (ticket.current || !paths.length) return;
    const session: Ticket = { id: crypto.randomUUID(), stopped: false, started: false };
    ticket.current = session;
    revision.current++;
    const liveDetails = new Map<string, Message>();
    setDetails(new Map());
    setRunning(true);
    setError('');
    const initial: Result = {
      id: session.id,
      timestamp: Date.now(),
      environment: options.environment,
      requests: paths,
      iterations: options.repeats * (options.rows.length || 1),
      cells: [],
      cancelled: false,
    };
    setResult(initial);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let buffered: Message['cell'][] = [];
    let preparing = '';
    try {
      const steps = [];
      for (const path of paths) {
        if (session.stopped) break;
        preparing = path;
        const snap = checked(await call<Snapshot>('api_request_read', { root, path }));
        steps.push({
          path,
          request: snap.document.tcp ? snap.document : wireRequest(snap.document, snap),
        });
      }
      preparing = '';
      if (session.stopped) {
        if (ticket.current === session) setResult(null);
        return;
      }
      const events = new Channel<Message>((message) => {
        if (ticket.current !== session) return;
        if (liveDetails.size >= 1024) liveDetails.delete(liveDetails.keys().next().value!);
        liveDetails.set(cellId(message.cell), message);
        buffered.push(message.cell);
        if (timer === undefined)
          timer = setTimeout(() => {
            timer = undefined;
            if (ticket.current !== session) return;
            const next = buffered;
            buffered = [];
            setDetails(new Map(liveDetails));
            setResult((v) => (v?.id === session.id ? { ...v, cells: [...v.cells, ...next] } : v));
          }, 80);
      });
      session.started = true;
      const saved = await call<Result>('api_runner_start', {
        id: session.id,
        root,
        steps,
        options,
        events,
      });
      if (ticket.current === session) {
        setResult(saved);
        setDetails(new Map(liveDetails));
        setHistory((v) =>
          [
            { id: saved.id, timestamp: saved.timestamp },
            ...v.filter((x) => x.id !== saved.id),
          ].slice(0, 50),
        );
      }
      return true;
    } catch (e) {
      if (ticket.current === session) {
        const reason = errorText(e);
        setError(preparing ? tr('api.runner.prepareError', { path: preparing, reason }) : reason);
        setResult(null);
      }
      return false;
    } finally {
      clearTimeout(timer);
      if (ticket.current === session) {
        ticket.current = null;
        setRunning(false);
      }
    }
  }
  return {
    result,
    history,
    running,
    error,
    details,
    open,
    run,
    stop: () => {
      if (ticket.current) cancel(ticket.current);
    },
  };
}
