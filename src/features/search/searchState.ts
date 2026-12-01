/**
 * The search tab's results, kept from the events of `file_search_start` (`file_search.rs`). Pure
 * functions, so the order and the words shown can be tested without the app.
 */

/** Finding by file name, or by what files hold (FX.5). */
export type SearchMode = 'name' | 'content';

export type SearchOptions = {
  caseSensitive: boolean;
  /** Hidden files and what `.gitignore` leaves out, which are skipped by default. */
  includeIgnored: boolean;
  /** The content search's words as a regular expression (FX.5). */
  regex: boolean;
};

export const defaultOptions: SearchOptions = {
  caseSensitive: false,
  includeIgnored: false,
  regex: false,
};

/** One file found by name. `rank` counts the words only in its folders: lower comes first. */
export type NameHit = { path: string; rank: number };
export type LineHit = { line: number; text: string };
/** The lines of one file a content search found (FX.5). */
export type FileMatches = { path: string; lines: LineHit[] };

export type SearchSummary = {
  count: number;
  /** The search stopped at its limit. */
  limited: boolean;
  /** Folders that could not be read, and names that could not be read as text. */
  skipped: number;
  /** Whether `.gitignore` left files out. A server's `find` knows nothing of it. */
  gitignore: boolean;
};

export type SearchEvent =
  | { kind: 'names'; hits: NameHit[] }
  | ({ kind: 'matches' } & FileMatches)
  | ({ kind: 'done' } & SearchSummary)
  | { kind: 'failed'; message: string };

export type Results = { names: NameHit[]; files: FileMatches[] };

export type SearchState =
  | { status: 'idle' }
  | { status: 'running'; results: Results }
  | { status: 'stopped'; results: Results }
  | { status: 'done'; results: Results; summary: SearchSummary }
  | { status: 'failed'; results: Results; message: string };

/** The most names a search reports (`NAME_LIMIT`). */
export const NAME_LIMIT = 5000;

const empty: Results = { names: [], files: [] };
export const running: SearchState = { status: 'running', results: empty };

const resultsOf = (state: SearchState) => (state.status === 'idle' ? empty : state.results);

/** A file name first, then a shallower path, then the path's own order. */
export function compareHits(a: NameHit, b: NameHit) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  const depth = a.path.split(/[\\/]/).length - b.path.split(/[\\/]/).length;
  if (depth) return depth;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/** The state after one event. Events of a search that has ended change nothing. */
export function applyEvent(state: SearchState, event: SearchEvent): SearchState {
  if (state.status !== 'running') return state;
  const results = resultsOf(state);
  switch (event.kind) {
    case 'names':
      return {
        status: 'running',
        results: { ...results, names: [...results.names, ...event.hits].sort(compareHits) },
      };
    case 'matches':
      return {
        status: 'running',
        results: {
          ...results,
          files: [...results.files, { path: event.path, lines: event.lines }],
        },
      };
    case 'done': {
      const { count, limited, skipped, gitignore } = event;
      return { status: 'done', results, summary: { count, limited, skipped, gitignore } };
    }
    case 'failed':
      return { status: 'failed', results, message: event.message };
  }
}

export const stopped = (state: SearchState): SearchState =>
  state.status === 'running' ? { status: 'stopped', results: state.results } : state;

/** The path below `root`, as the result list shows it. Paths outside it stay whole. */
export function relativeTo(root: string, path: string) {
  const base = root.replace(/[\\/]+$/, '');
  const rest = path.slice(base.length);
  if (!path.startsWith(base) || !/^[\\/]/.test(rest)) return path;
  return rest.replace(/^[\\/]+/, '');
}

/** A shown path split into its folder and its name, composed as typed (macOS names come as NFD). */
export function shownParts(root: string, path: string) {
  const relative = relativeTo(root, path).normalize('NFC');
  const at = Math.max(relative.lastIndexOf('/'), relative.lastIndexOf('\\'));
  return { folder: relative.slice(0, at + 1), name: relative.slice(at + 1) };
}

/** The folder a found file is in, and its name, for showing it in the file view. */
export function folderOf(path: string) {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (at < 0) return { folder: path, name: '' };
  // `/a` is in `/`, and `C:\a` in `C:\`.
  const folder = at === 0 || path[at - 1] === ':' ? path.slice(0, at + 1) : path.slice(0, at);
  return { folder, name: path.slice(at + 1) };
}

/** Where a search runs, for the words about `.gitignore`. A WSL folder is searched as a server's. */
export type SearchHost = 'local' | 'wsl' | 'server';

/** What the options say beside the hidden-files choice: only a server's search lacks `.gitignore`. */
export function ignoreNote(host: SearchHost, mode: SearchMode) {
  if (host === 'local' || mode === 'content') return null;
  const where = host === 'wsl' ? 'WSL에서' : '서버에서';
  return `${where} 이름으로 찾을 때는 .gitignore를 적용하지 않고 숨김 항목만 뺍니다.`;
}

const count = (value: number) => value.toLocaleString('ko-KR');

/** The line above the results: progress, the count and why it may be short. */
export function summaryText(state: SearchState, options: SearchOptions) {
  switch (state.status) {
    case 'idle':
      return '';
    case 'running':
      return `찾는 중… ${count(state.results.names.length)}개`;
    case 'stopped':
      return `중지했습니다. 지금까지 ${count(state.results.names.length)}개`;
    case 'failed':
      return state.message;
    case 'done': {
      const { summary } = state;
      const parts = [summary.count ? `${count(summary.count)}개` : '찾은 파일이 없습니다'];
      if (summary.limited) parts.push(`상한 ${count(NAME_LIMIT)}개에서 멈췄습니다`);
      if (summary.skipped) parts.push(`읽지 못한 항목 ${count(summary.skipped)}개`);
      if (!summary.gitignore && !options.includeIgnored) parts.push('.gitignore 미적용');
      return parts.join(' · ');
    }
  }
}
