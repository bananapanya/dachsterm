/**
 * The search tab's results, kept from the events of `file_search_start` (`file_search.rs`). Pure
 * functions, so the order and the words shown can be tested without the app.
 */

/** Finding by file name, or by what files hold. */
export type SearchMode = 'name' | 'content';

/**
 * What a server's or a WSL distribution's content search ran: `rg` applies `.gitignore`, the
 * others only leave out hidden names, and BusyBox's `grep` reads binary files as text.
 */
export type ContentTool = 'rg' | 'grep' | 'busybox';

export type SearchOptions = {
  caseSensitive: boolean;
  /** Hidden files and what `.gitignore` leaves out, which are skipped by default. */
  includeIgnored: boolean;
  /** The content search's text as a regular expression rather than as written. */
  regex: boolean;
};

export const defaultOptions: SearchOptions = {
  caseSensitive: false,
  includeIgnored: false,
  regex: false,
};

/** One file found by name. `rank` counts the words only in its folders: lower comes first. */
export type NameHit = { path: string; rank: number };
/** A found line, from 1, and its first 240 characters. */
export type LineHit = { line: number; text: string };
/** The lines of one file a content search found. */
export type FileMatches = { path: string; lines: LineHit[] };

export type SearchSummary = {
  /** Names, or files for a content search. */
  count: number;
  /** The lines a content search found. */
  lines: number;
  /** The search stopped at its limit. */
  limited: boolean;
  /** Folders and files that could not be read, names that are not text, files too large. */
  skipped: number;
  /** Whether `.gitignore` left files out. A server's `find` knows nothing of it. */
  gitignore: boolean;
};

export type SearchEvent =
  | { kind: 'names'; hits: NameHit[] }
  | { kind: 'matches'; files: FileMatches[] }
  | { kind: 'tool'; tool: ContentTool }
  | ({ kind: 'done' } & SearchSummary)
  | { kind: 'failed'; message: string };

export type Results = { names: NameHit[]; files: FileMatches[]; tool?: ContentTool };

export type SearchState =
  | { status: 'idle' }
  | { status: 'running'; results: Results }
  | { status: 'stopped'; results: Results }
  | { status: 'done'; results: Results; summary: SearchSummary }
  | { status: 'failed'; results: Results; message: string };

/** The most names a search reports (`NAME_LIMIT`). */
export const NAME_LIMIT = 5000;
/** The most files and lines a content search reports (`FILE_LIMIT`, `LINE_LIMIT`). */
export const FILE_LIMIT = 500;
export const LINE_LIMIT = 5000;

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

const byPath = (a: FileMatches, b: FileMatches) =>
  compareHits({ path: a.path, rank: 0 }, { path: b.path, rank: 0 });

/** Found files in the order names are shown. A file that comes again adds its lines. */
function addFiles({ files }: Results, more: FileMatches[]) {
  const next = [...files];
  for (const file of more) {
    const at = next.findIndex((old) => old.path === file.path);
    if (at < 0) next.push(file);
    else next[at] = { path: file.path, lines: [...next[at].lines, ...file.lines] };
  }
  return next.sort(byPath);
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
      return { status: 'running', results: { ...results, files: addFiles(results, event.files) } };
    case 'tool':
      return { status: 'running', results: { ...results, tool: event.tool } };
    case 'done': {
      const { count, lines, limited, skipped, gitignore } = event;
      return { status: 'done', results, summary: { count, lines, limited, skipped, gitignore } };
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

/**
 * What the options say beside the hidden-files choice. A server's name search never applies
 * `.gitignore`; its content search does only with `rg`, which shows once the search has named its
 * tool.
 */
export function ignoreNote(host: SearchHost, mode: SearchMode, tool?: ContentTool) {
  if (host === 'local') return null;
  if (mode === 'content') {
    if (!tool || tool === 'rg') return null;
    return `이 ${host === 'wsl' ? '배포판' : '서버'}에는 rg가 없어 .gitignore를 적용하지 않습니다.`;
  }
  const where = host === 'wsl' ? 'WSL에서' : '서버에서';
  return `${where} 이름으로 찾을 때는 .gitignore를 적용하지 않고 숨김 항목만 뺍니다.`;
}

const count = (value: number) => value.toLocaleString('ko-KR');

/** What a search found so far, in the words of its mode. */
const soFar = (results: Results, mode: SearchMode) =>
  mode === 'content' ? `파일 ${count(results.files.length)}개` : `${count(results.names.length)}개`;

/** The line above the results: progress, the count and why it may be short. */
export function summaryText(state: SearchState, options: SearchOptions, mode: SearchMode) {
  switch (state.status) {
    case 'idle':
      return '';
    case 'running':
      return `찾는 중… ${soFar(state.results, mode)}`;
    case 'stopped':
      return `중지했습니다. 지금까지 ${soFar(state.results, mode)}`;
    case 'failed':
      return state.message;
    case 'done':
      return mode === 'content'
        ? contentSummary(state.summary, state.results.tool, options)
        : nameSummary(state.summary, options);
  }
}

function nameSummary(summary: SearchSummary, options: SearchOptions) {
  const parts = [summary.count ? `${count(summary.count)}개` : '찾은 파일이 없습니다'];
  if (summary.limited) parts.push(`상한 ${count(NAME_LIMIT)}개에서 멈췄습니다`);
  if (summary.skipped) parts.push(`읽지 못한 항목 ${count(summary.skipped)}개`);
  if (!summary.gitignore && !options.includeIgnored) parts.push('.gitignore 미적용');
  return parts.join(' · ');
}

function contentSummary(
  summary: SearchSummary,
  tool: ContentTool | undefined,
  options: SearchOptions,
) {
  const parts = [
    summary.count
      ? `파일 ${count(summary.count)}개 · 줄 ${count(summary.lines)}개`
      : '찾은 내용이 없습니다',
  ];
  if (summary.limited)
    parts.push(`상한(파일 ${count(FILE_LIMIT)}개·줄 ${count(LINE_LIMIT)}개)에서 멈췄습니다`);
  if (summary.skipped) parts.push(`읽지 못했거나 너무 큰 파일 ${count(summary.skipped)}개`);
  if (!summary.gitignore && !options.includeIgnored)
    parts.push(tool && tool !== 'rg' ? 'rg가 없어 .gitignore 미적용' : '.gitignore 미적용');
  if (tool === 'busybox') parts.push('이진 파일의 줄이 섞일 수 있음');
  return parts.join(' · ');
}

/** The found files to draw while at most `budget` lines are drawn, and the lines left out. */
export function shownFiles(files: FileMatches[], budget: number) {
  const shown: FileMatches[] = [];
  let left = budget;
  let total = 0;
  for (const file of files) {
    total += file.lines.length;
    if (left <= 0) continue;
    shown.push(left >= file.lines.length ? file : { ...file, lines: file.lines.slice(0, left) });
    left -= file.lines.length;
  }
  return { shown, hidden: Math.max(0, total - budget) };
}
