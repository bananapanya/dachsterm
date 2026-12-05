import type { AgentProgram } from '../../lib/agentResume';
/** Short numbers and spans for a fixed-width grid. */

export const formatCount = (n: number) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(2)}M`
    : n >= 1e3
      ? `${(n / 1e3).toFixed(1)}k`
      : String(Math.round(n));

/** A model without its `claude-` prefix, and the reasoning effort it answered with. */
/** The agent a session is, where it is not the one most are: `Codex`, a name not translated. */
export const programName = (program: AgentProgram) => (program === 'codex' ? 'Codex' : '');

export const modelLabel = (model: string | null, effort: string | null) =>
  [(model ?? '').replace(/^claude-/, ''), effort ?? ''].filter(Boolean).join(' ');

/** `42s`, `7m`, `3h05`, `2d4h`. */
export function formatSpan(seconds: number) {
  const s = Math.max(0, seconds);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400)
    return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
  return `${Math.floor(s / 86400)}d${Math.floor((s % 86400) / 3600)}h`;
}

export const clockTime = (ms: number) => {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
};

/** Cells a character takes: two for Hangul and other wide characters, one otherwise. */
export function cellWidth(ch: string) {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x1100 && c <= 0x115f) ||
    (c >= 0x2e80 && c <= 0xa4cf) ||
    (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xff00 && c <= 0xff60)
    ? 2
    : 1;
}

export function cellLength(text: string) {
  let n = 0;
  for (const ch of text) n += cellWidth(ch);
  return n;
}

/** `text` cut to `cells`, ending in `…` when it was longer. */
export function clipCells(text: string, cells: number) {
  if (cellLength(text) <= cells) return text;
  let out = '';
  let used = 0;
  for (const ch of text) {
    const w = cellWidth(ch);
    if (used + w > cells - 1) break;
    out += ch;
    used += w;
  }
  return `${out}…`;
}

/**
 * Where something `width` wide starts when it is centered on `center` but must stay within
 * `[lo, hi]`, which is assumed to be at least `width` wide.
 */
export const centerWithin = (center: number, width: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi - width, center - width / 2));

/** The last path segment, for a working folder or a file. */
export const baseName = (path: string) =>
  path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() ?? path;

/** Share of input served from the prompt cache, or null before any input. */
export function cacheHit(tokens: { input: number; cacheRead: number; cacheCreation: number }) {
  const all = tokens.input + tokens.cacheRead + tokens.cacheCreation;
  return all > 0 ? tokens.cacheRead / all : null;
}
