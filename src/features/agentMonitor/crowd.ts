/** How the zones hold more sessions than fit at their full size: smaller first, then a part of them. */

/** The sessions a zone shows: `count` of them from the one at `first`. */
export type Span = { first: number; count: number };

/** The narrowest a session gets in the play and context zones, in cells. */
export const SLOT_MIN = 6;
/** The smallest a character gets, as a share of its full size. */
const SCALE_MIN = 0.5;
/** Subagents a character's place has room for before the character gets smaller. */
const MINIS_ROOM = 2;

/** How many sessions fit side by side in `cells`. */
export const fitAcross = (cells: number) => Math.max(1, Math.floor(cells / SLOT_MIN));

/**
 * The part of `total` sessions to show where `fit` do. It stays where it was, at `first`, and
 * moves only as far as it must to hold the `selected` one; a selection outside the sessions (an
 * ended one) moves nothing.
 */
export function spanOf(first: number, total: number, fit: number, selected: number): Span {
  const count = Math.min(total, Math.max(0, fit));
  let at = first;
  if (selected >= 0 && selected < total && count)
    at = Math.max(selected - count + 1, Math.min(selected, at));
  return { first: Math.max(0, Math.min(total - count, at)), count };
}

/** Which sessions a zone shows, as `11–20 / 24`; empty when it shows them all. */
export const spanNote = ({ first, count }: Span, total: number) =>
  count < total ? `${first + 1}–${first + count} / ${total}` : '';

/**
 * How large a character is drawn, as a share of its full size, so that it and two subagents keep
 * to its place. `width` is its full width and `step` a subagent's, in the same unit as `place`.
 */
export const characterScale = (place: number, width: number, step: number) =>
  Math.max(SCALE_MIN, Math.min(1, place / (width * 1.1 + step * MINIS_ROOM)));

/** How many of `count` subagents stand beside a character of `width` in its place. */
export function minisBeside(count: number, place: number, width: number, step: number) {
  return Math.min(count, Math.max(1, Math.floor((place - width * 1.1) / step)));
}
