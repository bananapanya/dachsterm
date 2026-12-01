import { Channel } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { call, errorText } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import {
  applyEvent,
  running,
  stopped,
  type SearchEvent,
  type SearchMode,
  type SearchOptions,
  type SearchState,
} from './searchState';

export type SearchRequest = {
  source: Source;
  root: string;
  query: string;
  mode: SearchMode;
  options: SearchOptions;
};

function cancel(id: string) {
  // Nothing to do when it fails: the search has ended, or the app is not there to stop it.
  void call('file_search_cancel', { id }).catch(() => {});
}

/**
 * One tab's search. A new search replaces the one before, on this computer or the server, and
 * leaving the tab stops it. Only the latest search's events change what is shown. Results belong
 * to one place, named by `scope`: when it changes the search ends and its results go.
 */
export function useFileSearch(scope: string) {
  const [id] = useState(() => crypto.randomUUID());
  const [state, setState] = useState<SearchState>({ status: 'idle' });
  /** Which search the events belong to; a stopped or replaced one no longer counts. */
  const current = useRef(0);
  /** Whether the backend may still be running the latest search. */
  const live = useRef(false);
  const start = (request: SearchRequest) => {
    const run = ++current.current;
    const events = new Channel<SearchEvent>();
    events.onmessage = (event) => {
      if (run === current.current) setState((old) => applyEvent(old, event));
    };
    live.current = true;
    setState(running);
    call('file_search_start', { id, ...request, onEvent: events }).then(
      () => {
        if (run === current.current) live.current = false;
      },
      (e: unknown) => {
        if (run !== current.current) return;
        live.current = false;
        setState((old) => applyEvent(old, { kind: 'failed', message: errorText(e) }));
      },
    );
  };
  const end = () => {
    current.current++;
    if (live.current) cancel(id);
    live.current = false;
  };
  /** Ends the search and keeps what it found so far. */
  const stop = () => {
    end();
    setState(stopped);
  };
  /** Ends the search and forgets its results, as when the words are cleared. */
  const reset = () => {
    end();
    setState({ status: 'idle' });
  };
  useEffect(
    () => () => {
      // A new place, or the tab closing, ends the work behind the results.
      current.current++;
      if (live.current) cancel(id);
      live.current = false;
      setState({ status: 'idle' });
    },
    [id, scope],
  );
  return { state, start, stop, reset };
}
