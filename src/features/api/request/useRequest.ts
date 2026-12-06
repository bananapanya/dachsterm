import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { call, errorText } from '../../../lib/ipc';
import type { HttpResponse } from '../response/types';
import { authScope, checked, wireRequest, type RequestData, type Snapshot } from './model';

type State = { base: Snapshot | null; draft: RequestData | null; conflict: Snapshot | null };
type Action =
  | { kind: 'read'; snapshot: Snapshot }
  | { kind: 'useDisk' }
  | { kind: 'edit'; update: (d: RequestData) => RequestData }
  | { kind: 'saved'; snapshot: Snapshot; sent: RequestData }
  | { kind: 'conflict'; snapshot: Snapshot };
const initial: State = { base: null, draft: null, conflict: null };
function equal(a: RequestData | null, b: RequestData | null) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
export function requestState(state: State, action: Action): State {
  switch (action.kind) {
    case 'edit':
      return state.draft ? { ...state, draft: action.update(state.draft) } : state;
    case 'useDisk':
      return state.conflict
        ? { base: state.conflict, draft: state.conflict.document, conflict: null }
        : state;
    case 'conflict':
      return { ...state, conflict: action.snapshot };
    case 'saved':
      return {
        base: action.snapshot,
        draft: equal(action.sent, state.draft) ? action.snapshot.document : state.draft,
        conflict: null,
      };
    case 'read':
      if (action.snapshot.revision === state.base?.revision)
        return { ...state, base: action.snapshot, conflict: null };
      if (state.base && !equal(state.base.document, state.draft))
        return { ...state, conflict: action.snapshot };
      return { base: action.snapshot, draft: action.snapshot.document, conflict: null };
  }
}
export function useRequest(root: string, path: string, environment: string | null) {
  const [state, dispatch] = useReducer(requestState, initial);
  const scope = JSON.stringify([
    environment,
    authScope(state.draft, state.base?.inheritedAuth ?? null),
  ]);
  const [credential, setCredential] = useState({ scope: '', value: '' });
  const secret = scope === credential.scope ? credential.value : '';
  const setSecret = (value: string) => setCredential({ scope, value });
  const [notice, setNotice] = useState('');
  const [readError, setReadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [responses, setResponses] = useState<HttpResponse[]>([]);
  const revision = useRef<symbol | null>(null);
  const target = JSON.stringify([root, path]);
  const [loaded, setLoaded] = useState('');
  const runId = useRef<string | null>(null);
  const savingNow = useRef(false);
  const dirty = useMemo(
    () => !!state.base && !equal(state.base.document, state.draft),
    [state.base, state.draft],
  );
  useEffect(() => {
    let connected = true;
    async function read() {
      const n = Symbol();
      revision.current = n;
      try {
        const snap = checked(await call<Snapshot>('api_request_read', { root, path }));
        if (connected && revision.current === n) {
          dispatch({ kind: 'read', snapshot: snap });
          setLoaded(target);
          setReadError('');
        }
      } catch (e) {
        if (connected && revision.current === n) setReadError(errorText(e));
      }
    }
    const refresh = () => {
      if (!savingNow.current) void read();
    };
    void read();
    window.addEventListener('focus', refresh);
    window.addEventListener('dachsterm-api-reread', refresh);
    window.addEventListener('dachsterm-api-changed', refresh);
    return () => {
      connected = false;
      revision.current = null;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('dachsterm-api-reread', refresh);
      window.removeEventListener('dachsterm-api-changed', refresh);
    };
  }, [root, path, target]);
  useEffect(() => {
    return () => {
      const id = runId.current;
      if (id) {
        runId.current = null;
        // The tab is gone. Completion may already have removed the operation.
        void call('api_send_cancel', { id }).catch(() => {});
      }
    };
  }, []);
  async function save(overwrite = false) {
    const { draft, base, conflict } = state;
    if (loaded !== target || !base || !draft || savingNow.current || (conflict && !overwrite))
      return;
    const n = Symbol();
    revision.current = n;
    savingNow.current = true;
    setSaving(true);
    setNotice('');
    try {
      const result = await call<{ status: 'saved' | 'conflict'; snapshot: Snapshot }>(
        'api_request_save',
        {
          root,
          path,
          document: draft,
          revision: (overwrite ? conflict?.revision : null) ?? base.revision,
        },
      );
      if (n !== revision.current) return;
      const snapshot = checked(result.snapshot);
      if (result.status === 'conflict') dispatch({ kind: 'conflict', snapshot });
      else {
        dispatch({ kind: 'saved', snapshot, sent: draft });
        window.dispatchEvent(new Event('dachsterm-api-changed'));
      }
    } catch (e) {
      if (n === revision.current) setNotice(errorText(e));
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
  }
  async function send(saveToFile = false) {
    if (loaded !== target || !state.draft || !state.base || runId.current) return;
    const id = crypto.randomUUID();
    runId.current = id;
    setRunning(true);
    setNotice('');
    try {
      const request = wireRequest(state.draft, state.base);
      const response = await call<HttpResponse | null>('api_send', {
        root,
        path,
        request,
        environment,
        secret,
        id,
        saveToFile,
      });
      if (runId.current === id && response) {
        setResponses((old) => [response, ...old.slice(0, 1)]);
        setNotice([response.cookieError, response.historyError].filter(Boolean).join(' '));
        window.dispatchEvent(new Event('dachsterm-api-changed'));
      }
    } catch (e) {
      if (runId.current === id) setNotice(errorText(e));
    } finally {
      if (runId.current === id) {
        runId.current = null;
        setRunning(false);
      }
    }
  }
  async function cancel() {
    const id = runId.current;
    if (id)
      try {
        await call('api_send_cancel', { id });
      } catch (e) {
        setNotice(errorText(e));
      }
  }
  return {
    ...state,
    responses,
    secret,
    setSecret,
    dirty,
    saving,
    running,
    notice: [notice, readError].filter(Boolean).join(' '),
    save,
    send,
    cancel,
    edit: (update: (d: RequestData) => RequestData) => dispatch({ kind: 'edit', update }),
    useDisk: () => dispatch({ kind: 'useDisk' }),
  };
}
