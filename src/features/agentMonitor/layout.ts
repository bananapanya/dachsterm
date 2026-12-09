import { timelineRows } from './timeline';

/** A zone's box, in cells. */
export type Zone = { x: number; y: number; w: number; h: number };

export type Layout = {
  header: boolean;
  footer: boolean;
  play: Zone | null;
  context: Zone | null;
  timeline: (Zone & { waveRows: number }) | null;
  sessions: Zone | null;
  log: Zone | null;
};

/** The play zone at its full height, and the shortest it gets before it is left out. */
const PLAY_ROWS = 9;
const PLAY_SHORT = 8;
/** The context zone: the height it grows to first, and the shortest that still shows a tank. */
const CONTEXT_ROWS = 10;
const CONTEXT_MIN = 6;
/** The sessions zone's least: its border, the column titles and one session. */
const SESSIONS_MIN = 4;
/** The rows the zones under the play zone keep before the timeline takes any. */
const TIMELINE_KEEPS = 22;
const TIMELINE_COLS = 40;
/** From this height the zones stack at their full sizes, whatever the width. */
const TALL_ROWS = 26;
/** Shorter than `TALL_ROWS` and at least this wide, the play and context zones stand side by side. */
const BESIDE_COLS = 120;
/** Narrower than this, the log gives its room to the table. */
const LOG_COLS = 110;
/** The header and the key hints give their rows to the zones in a short window. */
const HEADER_ROWS = 5;
const FOOTER_ROWS = 16;
/** A zone smaller than this has no room inside its border. */
const ZONE_COLS = 12;
const ZONE_ROWS = 3;

/**
 * Where each zone goes in a grid of `cols` by `rows`. Every size draws what fits: when the height
 * runs short the zones leave in the order timeline, sessions, play, and the context zone stays to
 * the last. A short but wide window puts the play and context zones side by side instead.
 */
export function layoutOf(cols: number, rows: number, sessions: number): Layout {
  const header = rows >= HEADER_ROWS;
  const footer = rows >= FOOTER_ROWS;
  const layout: Layout = {
    header,
    footer,
    play: null,
    context: null,
    timeline: null,
    sessions: null,
    log: null,
  };
  const top = header ? 1 : 0;
  const room = rows - top - (footer ? 1 : 0);
  if (cols < ZONE_COLS || room < ZONE_ROWS) return layout;
  let y = top;
  let rest = room;

  if (cols >= BESIDE_COLS && rows < TALL_ROWS && room >= PLAY_SHORT) {
    const below = room >= PLAY_SHORT + SESSIONS_MIN;
    const band = below ? Math.max(PLAY_SHORT, Math.min(CONTEXT_ROWS, room - SESSIONS_MIN)) : room;
    const playCols = Math.max(44, Math.min(72, Math.round(cols * 0.4)));
    layout.play = { x: 0, y, w: playCols, h: band };
    layout.context = { x: playCols, y, w: cols - playCols, h: band };
    y += band;
    rest -= band;
  } else {
    // The first that fits: everything, everything with a shorter play zone, then without the
    // sessions, then the context zone alone.
    const withSessions = CONTEXT_MIN + SESSIONS_MIN;
    const play =
      [PLAY_ROWS, PLAY_SHORT].find((h) => rest >= h + withSessions) ??
      [PLAY_ROWS, PLAY_SHORT].find((h) => rest >= h + CONTEXT_MIN) ??
      0;
    if (play) {
      layout.play = { x: 0, y, w: cols, h: play };
      y += play;
      rest -= play;
    }
    // Up to four rows of waves per session, as the waves need some height to swell, fewer when
    // they do not fit.
    const waveRows =
      sessions > 0 && cols >= TIMELINE_COLS && play === PLAY_ROWS
        ? ([4, 3, 2, 1].find((n) => rest - timelineRows(sessions, n) - 2 >= TIMELINE_KEEPS) ?? 0)
        : 0;
    const lineRows = waveRows ? timelineRows(sessions, waveRows) + 2 : 0;
    rest -= lineRows;
    const context =
      rest >= withSessions
        ? Math.min(Math.max(CONTEXT_ROWS, Math.round(rest * 0.45)), rest - SESSIONS_MIN)
        : rest;
    layout.context = { x: 0, y, w: cols, h: context };
    y += context;
    rest -= context;
    if (waveRows) {
      layout.timeline = { x: 0, y, w: cols, h: lineRows, waveRows };
      y += lineRows;
    }
  }

  if (rest >= SESSIONS_MIN) {
    const left = cols >= LOG_COLS ? Math.max(70, Math.round(cols * 0.56)) : cols;
    layout.sessions = { x: 0, y, w: left, h: rest };
    if (left < cols) layout.log = { x: left, y, w: cols - left, h: rest };
  }
  return layout;
}
