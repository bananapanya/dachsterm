import { useRef, useState } from 'react';
import { call } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import { workspaceFolders } from '../../lib/workspaceFolders';
import type { FileEntry } from './fileList';
import {
  cleanInput,
  completionSeparator,
  rankCandidates,
  splitInput,
  toAbsolute,
  wantsHome,
} from './pathCompletion';
import type { PathFlavor } from './pathSegments';
import { folderChoices, recentFolders } from './recentFolders';

type Listing = { path: string; entries: FileEntry[] };
/** One line of the list under the input. `text` is the whole input once it is chosen. */
export type Candidate = { label: string; text: string; entry?: FileEntry };
export type Suggestion = { head: string; partial: string; items: Candidate[] };

/** The same listing the file panels show, with no command of its own (FX.1). */
export function listFolder(source: Source, path: string) {
  return source.kind === 'local'
    ? call<Listing>('local_files_list', { targetId: source.targetId, path })
    : call<Listing>('sftp_list', { id: source.connectionId, path });
}

/** This PC's or the WSL user's home, or the folder SFTP and FTP start in after login. */
const homeOf = (source: Source) =>
  source.kind === 'local'
    ? call<string>('local_files_home', { targetId: source.targetId })
    : listFolder(source, '.').then((listing) => listing.path);

const empty: Suggestion = { head: '', partial: '', items: [] };

/**
 * Candidates for the address bar's input. The folder part of the text is listed once per edit,
 * and a listing never starts while another is still running: the text typed meanwhile asks again
 * when the running one ends.
 */
export function useAddressCompletion({
  source,
  flavor,
  current,
  place,
}: {
  source: Source;
  flavor: PathFlavor;
  /** The folder on screen, for relative input and for leaving it out of the recent list. */
  current: string;
  place: string;
}) {
  const [suggestion, setSuggestion] = useState(empty);
  const cache = useRef(new Map<string, FileEntry[]>());
  const listing = useRef(false);
  const latest = useRef<string | null>(null);
  const home = useRef<Promise<string> | null>(null);

  async function resolve(text: string) {
    const cleaned = cleanInput(text, flavor);
    if (!wantsHome(cleaned)) return toAbsolute(cleaned, flavor, current);
    home.current ??= homeOf(source);
    const base = await home.current.catch((e: unknown) => {
      home.current = null;
      throw e;
    });
    return toAbsolute(cleaned, flavor, current, base);
  }

  /** Null while another listing runs. A folder that cannot be listed has no candidates. */
  async function entriesOf(folder: string) {
    const known = cache.current.get(folder);
    if (known || listing.current) return known ?? null;
    listing.current = true;
    let entries: FileEntry[] = [];
    try {
      entries = (await listFolder(source, folder)).entries;
    } catch {
      // Nothing to suggest inside a folder that is missing or unreadable.
    }
    listing.current = false;
    cache.current.set(folder, entries);
    return entries;
  }

  async function suggest(text: string) {
    latest.current = text;
    if (!text.trim()) {
      const items = folderChoices(workspaceFolders.of(place), recentFolders(place), current);
      return setSuggestion({ head: '', partial: '', items });
    }
    const split = splitInput(text, flavor);
    if (!split) return setSuggestion(empty);
    let entries: FileEntry[] | null;
    try {
      entries = await entriesOf(await resolve(split.head));
    } catch {
      // No home folder, so `~` has nothing to complete.
      entries = [];
    }
    if (latest.current !== text) {
      // A newer text may have waited for this listing; it asks again now that it ended.
      if (entries && latest.current !== null) void suggest(latest.current);
      return;
    }
    if (!entries) return;
    const separator = completionSeparator(split.head, flavor);
    const items = rankCandidates(entries, split.partial).map((entry) => ({
      label: entry.name,
      text: `${split.head}${entry.name}${entry.directory ? separator : ''}`,
      entry,
    }));
    setSuggestion({ ...split, items });
  }

  /** A folder's entries for going there: the cached ones, or a fresh listing. Null on failure. */
  async function entriesFor(folder: string, fresh: boolean) {
    const known = fresh ? undefined : cache.current.get(folder);
    if (known) return known;
    try {
      const entries = (await listFolder(source, folder)).entries;
      cache.current.set(folder, entries);
      return entries;
    } catch {
      return null;
    }
  }

  return {
    suggestion,
    suggest: (text: string) => void suggest(text),
    resolve,
    entriesFor,
    /** Leaving the input forgets its listings, which may be stale by the next edit. */
    reset() {
      latest.current = null;
      cache.current.clear();
      setSuggestion(empty);
    },
  };
}
