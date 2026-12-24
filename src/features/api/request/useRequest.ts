import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { call, errorText } from '../../../lib/ipc';
import type { Source } from '../../../lib/sourceLink';
import type { HttpResponse } from '../response/types';
import {
  authScope,
  checked,
  tokenScope,
  wireRequest,
  type RequestData,
  type Snapshot,
} from './model';
import { rememberReplay } from '../collections/historyReplay';
import { isBlankDraft } from './draft';
import type { RequestFolder } from '../collections/requestFolder';
import { requestSent } from '../variables/state';

type State = { base: Snapshot | null; draft: RequestData | null; conflict: Snapshot | null };
type Action =
  | { kind: 'read'; snapshot: Snapshot }
  | { kind: 'readDraft'; snapshot: Snapshot }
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
    case 'readDraft':
      return {
        base: action.snapshot,
        draft: state.draft ?? action.snapshot.document,
        conflict: null,
      };
  }
}
export type DraftLocation = { root: string; path: string };
export type NewRequest = {
  fromHistory?: boolean;
  partialHistory?: boolean;
  initial: RequestData;
  saveAs: (
    doc: RequestData,
    folder?: RequestFolder,
    choose?: boolean,
  ) => Promise<DraftLocation | null>;
  saved: (location: DraftLocation) => void;
};
export function useRequest(
  root: string,
  path: string,
  environment: string | null,
  inheritedOrigin: string,
  create?: NewRequest,
  saveCopy?: (document: RequestData) => Promise<void>,
) {
  const seed = create?.initial;
  const [state, dispatch] = useReducer(requestState, seed, (document): State =>
    document
      ? {
          base: { document, revision: '', inheritedHeaders: [], inheritedAuth: null },
          draft: document,
          conflict: null,
        }
      : initial,
  );
  const scope = JSON.stringify([
    environment,
    state.draft?.settings?.origin || inheritedOrigin,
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
  const createdFile = useRef<{ location: DraftLocation; sent: RequestData } | null>(null);
  const dirty = useMemo(
    () =>
      (!!seed && !create?.fromHistory && !isBlankDraft(seed)) ||
      (!!state.base && !equal(state.base.document, state.draft)),
    [seed, create?.fromHistory, state.base, state.draft],
  );
  useEffect(() => {
    let connected = true;
    async function read() {
      const n = Symbol();
      revision.current = n;
      try {
        const snap = checked(await call<Snapshot>('api_request_read', { root, path }));
        if (connected && revision.current === n) {
          dispatch(
            seed
              ? { kind: 'readDraft', snapshot: { ...snap, document: seed } }
              : { kind: 'read', snapshot: snap },
          );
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
  }, [root, path, target, seed]);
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
  async function save(overwrite = false, folder?: RequestFolder, choose = false) {
    const { draft, base, conflict } = state;
    if (
      (!create && loaded !== target) ||
      !base ||
      !draft ||
      savingNow.current ||
      (conflict && !overwrite && !choose)
    )
      return;
    const n = Symbol();
    revision.current = n;
    savingNow.current = true;
    setSaving(true);
    setNotice('');
    try {
      if (create) {
        if (!createdFile.current) {
          const location = await create.saveAs(draft, folder, choose);
          if (!location) return;
          // A retry after a read failure must reopen the published file, never create a second copy.
          createdFile.current = { location, sent: draft };
        }
        const { location, sent } = createdFile.current;
        const snapshot = checked(await call<Snapshot>('api_request_read', location));
        dispatch({ kind: 'saved', snapshot, sent });
        create.saved(location);
        createdFile.current = null;
        window.dispatchEvent(new Event('dachsterm-api-changed'));
        return;
      }
      if (choose) {
        await saveCopy?.(draft);
        return;
      }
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
  const [tokenExpiry, setTokenExpiry] = useState<{ scope: string; at: number | null } | null>(null);
  async function send(
    source: Source | null,
    sourceName?: string,
    saveToFile = false,
    refreshToken?: { saveAs: string },
  ) {
    if (!source || loaded !== target || !state.draft || !state.base || runId.current) return;
    const id = crypto.randomUUID();
    runId.current = id;
    setRunning(true);
    setNotice('');
    try {
      const request = wireRequest(state.draft, state.base);
      const response = await call<HttpResponse | { oauth: { expiresIn: number | null } } | null>(
        'api_send',
        {
          root,
          path,
          request: refreshToken
            ? { ...request, refreshOauth: true, saveOauthAs: refreshToken.saveAs || null }
            : request,
          source,
          originProfile: state.draft.settings?.origin || inheritedOrigin,
          environment,
          secret,
          id,
          saveToFile,
        },
      );
      if (runId.current === id && response) {
        if (response.oauth)
          setTokenExpiry({
            scope: JSON.stringify([
              root,
              environment,
              source,
              tokenScope(state.draft, state.base.inheritedAuth),
            ]),
            at:
              response.oauth.expiresIn == null
                ? null
                : Date.now() + response.oauth.expiresIn * 1000,
          });
        if ('status' in response) {
          if (response.historyId !== undefined) {
            rememberReplay(root, path, response.historyId, state.draft, environment);
          }
          setResponses((old) => [{ ...response, sourceName }, ...old.slice(0, 1)]);
          setNotice([response.cookieError, response.historyError].filter(Boolean).join(' '));
        }
        window.dispatchEvent(new Event(requestSent));
      }
    } catch (e) {
      if (runId.current === id) {
        setNotice(errorText(e));
        window.dispatchEvent(new Event(requestSent));
      }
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
    tokenExpiry: (source: Source | null) =>
      tokenExpiry?.scope ===
      JSON.stringify([
        root,
        environment,
        source,
        tokenScope(state.draft, state.base?.inheritedAuth ?? null),
      ])
        ? tokenExpiry.at
        : undefined,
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
