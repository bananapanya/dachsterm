import { Channel } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { call, errorText } from '../../../lib/ipc';
import { sameSource, type Source } from '../../../lib/source';
import type { ArchiveListing } from './archiveModel';

/** What tells one state of an archive file from another. */
export type ArchiveFacts = { size: number | null; modified: number | null };

export type ListingState =
  /** `count` is how many entries have come so far. */
  | { status: 'loading'; count: number }
  | { status: 'stopped' }
  | { status: 'failed'; message: string }
  | { status: 'done'; listing: ArchiveListing };

type Remembered = { source: Source; path: string; facts: ArchiveFacts; listing: ArchiveListing };

// A `tar.gz` has no index, so listing it reads the whole file. The list is kept while the tab is
// open and used again as long as the file's path, size and time are the same. By tab id.
const remembered = new Map<string, Remembered>();

function cancel(id: string) {
  // Nothing to do when it fails: the listing has ended, or the app is not there to stop it.
  void call('archive_cancel', { id }).catch(() => {});
}

/** Called when the tab closes. */
export const forgetArchive = (id: string) => void remembered.delete(id);

function recall(id: string, source: Source, path: string, facts: ArchiveFacts) {
  const kept = remembered.get(id);
  const same =
    kept &&
    sameSource(kept.source, source) &&
    kept.path === path &&
    kept.facts.size === facts.size &&
    kept.facts.modified === facts.modified;
  return same ? kept.listing : null;
}

type Outcome = { key: string; state: ListingState };

/** Lists the archive once, and again only when the file changed or the user asks. */
export function useArchiveListing(id: string, source: Source, path: string, facts: ArchiveFacts) {
  const { size, modified } = facts;
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** The listing the user stopped. Its failure is the stop itself, not something to report. */
  const stopped = useRef('');
  const key = JSON.stringify([attempt, source, path, size, modified]);
  const kept = recall(id, source, path, { size, modified });
  useEffect(() => {
    if (recall(id, source, path, { size, modified })) return;
    let current = true;
    let running = true;
    const progress = new Channel<number>();
    progress.onmessage = (count) => {
      if (current && running && stopped.current !== key)
        setOutcome({ key, state: { status: 'loading', count } });
    };
    call<ArchiveListing>('archive_list', { id, source, path, onProgress: progress }).then(
      (listing) => {
        running = false;
        if (!current) return;
        remembered.set(id, { source, path, facts: { size, modified }, listing });
        setOutcome({ key, state: { status: 'done', listing } });
      },
      (e: unknown) => {
        running = false;
        if (current && stopped.current !== key)
          setOutcome({ key, state: { status: 'failed', message: errorText(e) } });
      },
    );
    return () => {
      current = false;
      // Leaving the tab or reading again ends the work behind it, on this computer or the server.
      if (running) cancel(id);
    };
  }, [id, source, path, size, modified, key]);
  const stop = () => {
    stopped.current = key;
    setOutcome({ key, state: { status: 'stopped' } });
    cancel(id);
  };
  const retry = () => {
    remembered.delete(id);
    setAttempt((value) => value + 1);
  };
  const state: ListingState = kept
    ? { status: 'done', listing: kept }
    : outcome?.key === key
      ? outcome.state
      : { status: 'loading', count: 0 };
  return { state, stop, retry };
}
