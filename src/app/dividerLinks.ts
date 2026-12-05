import { dividerRange, dividers, equalize, resize, type Divider } from './workspaceGeometry';
import type { LayoutNode, Size } from './workspaceLayout';

/**
 * Dividers that continue one another move as one line. In a 2 × 2 layout the top and bottom rows
 * are separate splits, so their vertical dividers are two dividers; when they sit on the same line
 * and meet end to end at the horizontal divider, dragging one drags the other, as a cross would.
 */
export type DividerRef = Pick<Divider, 'path' | 'index'>;

/** Collinear dividers closer than this, in pixels, are one line. */
const LINK_PX = 2;
/** A dragged line this close, in pixels, to a neighbouring divider's line lands on it. */
export const SNAP_PX = 8;
const EPSILON = 1e-6;

const same = (a: DividerRef, b: DividerRef) =>
  a.index === b.index && a.path.length === b.path.length && a.path.every((p, i) => p === b.path[i]);

/** The line's position across its direction, in pixels. */
const position = (d: Divider, canvas: Size) =>
  d.dir === 'row' ? d.x * canvas.width : d.y * canvas.height;

/** Whether one divider ends where the other starts, along their direction. */
function touching(a: Divider, b: Divider) {
  const [a0, a1] = a.dir === 'row' ? [a.y, a.y + a.length] : [a.x, a.x + a.length];
  const [b0, b1] = b.dir === 'row' ? [b.y, b.y + b.length] : [b.x, b.x + b.length];
  return Math.abs(a1 - b0) < EPSILON || Math.abs(b1 - a0) < EPSILON;
}

/** The divider and every divider that continues its line, directly or through another. */
export function linkedDividers(root: LayoutNode, divider: DividerRef, canvas: Size): Divider[] {
  const all = dividers(root);
  const start = all.find((d) => same(d, divider));
  if (!start) return [];
  const chain = [start];
  for (let i = 0; i < chain.length; i += 1) {
    for (const d of all) {
      if (
        d.dir === start.dir &&
        !chain.includes(d) &&
        touching(chain[i], d) &&
        Math.abs(position(d, canvas) - position(chain[i], canvas)) <= LINK_PX
      )
        chain.push(d);
    }
  }
  return chain;
}

/** Where `ref`'s value is measured from, in pixels: its line minus the size before it. */
function origin(root: LayoutNode, ref: DividerRef, canvas: Size) {
  const d = dividers(root).find((x) => same(x, ref));
  const range = dividerRange(root, ref, canvas);
  return d && range ? { at: position(d, canvas) - range.value, range, divider: d } : null;
}

/** The line positions, in pixels, that every divider of `links` can reach. */
function reach(root: LayoutNode, links: readonly DividerRef[], canvas: Size) {
  let min = -Infinity;
  let max = Infinity;
  for (const link of links) {
    const found = origin(root, link, canvas);
    if (!found) return null;
    min = Math.max(min, found.at + found.range.min);
    max = Math.min(max, found.at + found.range.max);
  }
  return max < min ? null : { min, max };
}

/**
 * Moves the dividers of `links` together so that `divider`, one of them, has `px` before it, as a
 * handle reports. With `snap`, a line that comes within `SNAP_PX` of a divider that would continue
 * it lands on that divider's line, so they move as one from the next drag.
 */
export function resizeLinked(
  root: LayoutNode,
  divider: DividerRef,
  links: readonly DividerRef[],
  px: number,
  canvas: Size,
  snap: boolean,
): LayoutNode {
  const own = origin(root, divider, canvas);
  const limits = reach(root, links, canvas);
  if (!own || !limits) return root;
  let line = Math.max(limits.min, Math.min(limits.max, own.at + px));
  if (snap) {
    const moving = links.map((l) => dividers(root).find((d) => same(d, l))).filter(Boolean);
    const nearest = dividers(root)
      .filter(
        (d) =>
          d.dir === own.divider.dir &&
          !links.some((l) => same(l, d)) &&
          moving.some((m) => m && touching(m, d)),
      )
      .map((d) => position(d, canvas))
      .filter((p) => p >= limits.min && p <= limits.max && Math.abs(p - line) <= SNAP_PX)
      .sort((a, b) => Math.abs(a - line) - Math.abs(b - line))[0];
    if (nearest !== undefined) line = nearest;
  }
  let next = root;
  for (const link of links) {
    const found = origin(next, link, canvas);
    if (found) next = resize(next, link, line - found.at, canvas);
  }
  return next;
}

/** Sets every split that owns one of `links` to equal sizes. */
export function equalizeLinked(root: LayoutNode, links: readonly DividerRef[]): LayoutNode {
  return links.reduce((node, link) => equalize(node, link.path), root);
}
