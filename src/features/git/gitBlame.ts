import { tr } from '../../lib/i18n';
import type { LineEdit } from '../../lib/editorLines';
import { relativeTime } from './commitCard';

/** `git_blame`'s reply (`git_blame.rs`). */
export type BlameRead =
  | { kind: 'blame'; root: string; porcelain: string }
  | { kind: 'outside' | 'untracked' | 'binary' | 'tooLarge' | 'timedOut' | 'stopped' };

/** Why a file has no line authors to show. */
export type BlameUnavailable = Exclude<BlameRead['kind'], 'blame' | 'stopped'>;

export type BlameCommit = {
  hash: string;
  author: string;
  /** Seconds since the epoch. */
  time: number;
  summary: string;
  /** Git's zero hash: the line changed in the working tree since the last commit. */
  uncommitted: boolean;
  /** Where the history Git walked ends, such as the first commit. */
  boundary: boolean;
  /** The file's name in this commit, which a rename changes. */
  filename: string;
  previous: { hash: string; filename: string } | null;
};

/** The text is the line as Git read it, to tell whether the editor's line still matches it. */
export type BlameLine = { commit: BlameCommit; text: string };

/** Which line of the blamed text an editor line came from, or null for a line it does not have. */
export type Origin = number | null;

const header = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+) (\d+)(?: \d+)?$/;
const zeroHash = /^0+$/;

function newCommit(hash: string): BlameCommit {
  return {
    hash,
    author: '',
    time: 0,
    summary: '',
    uncommitted: zeroHash.test(hash),
    boundary: false,
    filename: '',
    previous: null,
  };
}

/**
 * Reads `git blame --porcelain`. A commit's details come once, with the first line it wrote; the
 * lines after that name only its hash. Null for output that is not this format or misses a line.
 */
export function parsePorcelain(porcelain: string): BlameLine[] | null {
  const commits = new Map<string, BlameCommit>();
  const lines: BlameLine[] = [];
  let current: BlameCommit | null = null;
  let line = 0;
  for (const raw of porcelain.split('\n')) {
    if (raw.startsWith('\t')) {
      if (!current) return null;
      // A file Git did not convert keeps its CR, which the editor does not show as part of a line.
      lines[line - 1] = { commit: current, text: raw.slice(1).replace(/\r$/, '') };
      current = null;
      continue;
    }
    const head = header.exec(raw);
    if (head) {
      const hash = head[1];
      line = Number(head[3]);
      if (line < 1) return null;
      current = commits.get(hash) ?? newCommit(hash);
      commits.set(hash, current);
      continue;
    }
    if (!current) {
      if (raw === '') continue;
      return null;
    }
    const space = raw.indexOf(' ');
    const key = space < 0 ? raw : raw.slice(0, space);
    const value = space < 0 ? '' : raw.slice(space + 1);
    if (key === 'author') current.author = value;
    else if (key === 'author-time') current.time = Number(value) || 0;
    else if (key === 'summary') current.summary = value;
    else if (key === 'boundary') current.boundary = true;
    else if (key === 'filename') current.filename = value;
    else if (key === 'previous') {
      const at = value.indexOf(' ');
      if (at > 0) current.previous = { hash: value.slice(0, at), filename: value.slice(at + 1) };
    }
  }
  for (let index = 0; index < lines.length; index++) if (!lines[index]) return null;
  return current ? null : lines;
}

/** Past this many cells the middle of two texts is matched in order instead of compared. */
const maxCells = 1_000_000;

/**
 * Which blamed line each editor line is, when the editor's text differs from what Git read:
 * unsaved edits, or edits made while Git was reading. Equal lines at the start and the end match;
 * the lines between them match by their longest common run when that is cheap to find.
 */
export function alignLines(blamed: readonly string[], now: readonly string[]): Origin[] {
  const origins: Origin[] = now.map(() => null);
  let start = 0;
  while (start < blamed.length && start < now.length && blamed[start] === now[start]) {
    origins[start] = start;
    start++;
  }
  let endBlamed = blamed.length;
  let endNow = now.length;
  while (endBlamed > start && endNow > start && blamed[endBlamed - 1] === now[endNow - 1]) {
    endBlamed--;
    endNow--;
    origins[endNow] = endBlamed;
  }
  const rows = endBlamed - start;
  const columns = endNow - start;
  if (rows === 0 || columns === 0) return origins;
  if (rows * columns > maxCells) {
    // A line whose text differs is shown as not committed anyway (`lineBlame`).
    for (let i = 0; i < Math.min(rows, columns); i++) origins[start + i] = start + i;
    return origins;
  }
  // The common run of the rest from (i, j) on; one is at most 1000 long, so it fits 16 bits.
  const width = columns + 1;
  const common = new Uint16Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--)
    for (let j = columns - 1; j >= 0; j--)
      common[i * width + j] =
        blamed[start + i] === now[start + j]
          ? common[(i + 1) * width + j + 1] + 1
          : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (blamed[start + i] === now[start + j]) {
      origins[start + j] = start + i;
      i++;
      j++;
    } else if (common[(i + 1) * width + j] >= common[i * width + j + 1]) i++;
    else j++;
  }
  return origins;
}

/**
 * Follows the user's edits, so each line keeps the blamed line it came from without asking Git
 * again. The edits of one change name lines of the text before it and do not overlap. A changed
 * stretch of lines takes its old lines' origins from its top or its bottom, whichever has the text
 * the line now holds: Enter at the end of a line keeps that line above the new one, and at its
 * start below. A line whose text no longer matches its origin shows as not committed.
 */
export function trackEdits(
  origins: readonly Origin[],
  edits: readonly LineEdit[],
  lineText: (line: number) => string,
  originText: (origin: number) => string,
): Origin[] {
  const next = [...origins];
  const changed: { at: number; top: Origin[]; bottom: Origin[] }[] = [];
  // From the bottom up, so each edit's lines are still where it says.
  for (const edit of [...edits].sort((a, b) => b.from - a.from)) {
    const old = next.slice(edit.from - 1, edit.to);
    const top = Array.from({ length: edit.lines }, (_, k) => old[k] ?? null);
    const bottom = Array.from(
      { length: edit.lines },
      (_, k) => old[old.length - edit.lines + k] ?? null,
    );
    next.splice(edit.from - 1, old.length, ...top);
    const shift = edit.lines - old.length;
    changed.forEach((stretch) => (stretch.at += shift));
    changed.push({ at: edit.from, top, bottom });
  }
  for (const { at, top, bottom } of changed) {
    const matched = top.map((above, k) => {
      const text = lineText(at + k);
      const matches = (origin: Origin) => origin !== null && originText(origin) === text;
      return matches(above) ? above : matches(bottom[k]) ? bottom[k] : undefined;
    });
    const taken = new Set(matched);
    // A line typed into keeps its origin, so undoing the typing shows it committed again.
    matched.forEach((origin, k) => {
      const above = top[k];
      next[at + k - 1] = origin !== undefined ? origin : taken.has(above) ? null : above;
    });
  }
  return next;
}

/** The commit a line of the editor comes from, or null when it is not committed as it reads now. */
export function lineBlame(
  lines: readonly BlameLine[],
  origins: readonly Origin[],
  line: number,
  text: string,
): BlameCommit | null {
  const origin = origins[line - 1];
  const blamed = origin === null || origin === undefined ? undefined : lines[origin];
  if (!blamed || blamed.text !== text || blamed.commit.uncommitted) return null;
  return blamed.commit;
}

/** `author, 3 days ago · title`, or that the line is not committed yet. */
export function blameText(commit: BlameCommit | null, now = Date.now()) {
  if (!commit) return tr('git.blame.notCommittedYet');
  return tr('git.blame.line', {
    author: commit.author,
    when: relativeTime(commit.time, now),
    summary: commit.summary,
  });
}

export function unavailableText(reason: BlameUnavailable) {
  return {
    outside: tr('git.blame.outside'),
    untracked: tr('git.blame.untracked'),
    binary: tr('git.blame.binary'),
    tooLarge: tr('git.blame.tooLarge'),
    timedOut: tr('git.blame.timedOut'),
  }[reason];
}
