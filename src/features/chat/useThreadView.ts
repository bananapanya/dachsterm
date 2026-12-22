import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** How many entries are drawn at first, and how many more each step back adds. */
export const pageSize = 200;
/** Within this many pixels of an edge counts as being at it. */
const edge = 40;
/** Entries drawn above one that is shown from further back, so it is not at the very top. */
const lead = 20;

/**
 * The first entry drawn. With nothing pinned the window follows the newest page; pinned, it starts
 * where the reader left it, so entries are not taken away above what is being read.
 */
export const windowStart = (count: number, pinned: number | null) =>
  pinned === null ? Math.max(0, count - pageSize) : Math.max(0, Math.min(pinned, count - 1));

/** Where the window starts after one step back. */
export const olderStart = (start: number) => Math.max(0, start - pageSize);

/** Where the window must start to draw the entry at `index`. */
export const startShowing = (start: number, index: number) =>
  index >= start ? start : Math.max(0, index - lead);

type Left = { count: number; tail: unknown };

/**
 * How a long conversation is drawn and scrolled. Only the newest entries are drawn, and more as
 * the reader goes back. The view follows new output until the reader scrolls away from the end;
 * then it stays, says whether anything came since, and offers the way back.
 *
 * `count` is how many entries there are and `tail` the newest, which changes as it is written.
 */
export function useThreadView(count: number, tail: unknown) {
  /** The scrolling view, and the list of entries inside it. */
  const thread = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLOListElement>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  /** What the conversation was when the reader left its end. Null while following it. */
  const [left, setLeft] = useState<Left | null>(null);
  /** How far from the bottom the view was before older entries went in above it. */
  const keep = useRef<number | null>(null);
  const start = windowStart(count, pinned);
  const away = left !== null;

  useLayoutEffect(() => {
    const view = thread.current;
    if (!view) return;
    if (keep.current !== null) {
      view.scrollTop = view.scrollHeight - keep.current;
      keep.current = null;
    } else if (!away) view.scrollTop = view.scrollHeight;
  }, [count, tail, start, away]);

  // What is drawn can grow without a new entry: a reply's Markdown arriving, a tool's output
  // unfolded, a narrower window. While following, the end stays in view through that too.
  // `following` changes with the reader's own move, not with the drawing after it: the list can
  // be measured again in between, and older entries just drawn in must not count as new output.
  const following = useRef(true);
  useEffect(() => {
    const view = thread.current;
    const content = column.current;
    if (!view || !content || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (following.current) view.scrollTop = view.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const leave = () => {
    following.current = false;
    setLeft((was) => was ?? { count, tail });
  };
  const back = () => {
    following.current = true;
    setLeft(null);
    setPinned(null);
  };
  const older = () => {
    const view = thread.current;
    if (!view || start === 0) return;
    keep.current = view.scrollHeight - view.scrollTop;
    leave();
    setPinned(olderStart(start));
  };
  return {
    thread,
    column,
    /** The index of the first entry to draw. */
    start,
    /** The reader is away from the end of the conversation. */
    away,
    /** Something was written since the reader left the end. */
    unseen: left !== null && (left.count !== count || left.tail !== tail),
    older,
    onScroll: () => {
      const view = thread.current;
      if (!view) return;
      if (view.scrollHeight - view.scrollTop - view.clientHeight < edge) {
        if (left) back();
        return;
      }
      if (!left) {
        leave();
        setPinned(start);
      }
      if (view.scrollTop < edge) older();
    },
    /** Goes back to the end and follows it again. */
    toLatest: back,
    /** Draws the entry at `index` if the window starts after it. The caller scrolls to it. */
    reveal: (index: number) => {
      if (index >= start) return;
      leave();
      setPinned(startShowing(start, index));
    },
  };
}
