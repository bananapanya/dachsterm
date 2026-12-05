import { describe, expect, it } from 'vitest';
import { equalizeLinked, linkedDividers, resizeLinked, type DividerRef } from './dividerLinks';
import { dividers } from './workspaceGeometry';
import { applyPreset, type LayoutNode, type SplitNode } from './workspaceLayout';

const canvas = { width: 1000, height: 800 };
const ids = () => {
  let next = 0;
  return () => `g${next++}`;
};
/** Two rows of two: `column[row[a, b], row[c, d]]`. */
function grid(): LayoutNode {
  return applyPreset(
    {
      root: { type: 'group', id: 'root', tabs: [], active: '' },
      focused: 'root',
    },
    'grid',
    ids(),
  ).root;
}
const top: DividerRef = { path: [0], index: 0 };
const middle: DividerRef = { path: [], index: 0 };
const row = (root: LayoutNode, i: number) => (root as SplitNode).children[i] as SplitNode;
const refs = (list: DividerRef[]) => list.map((d) => `${d.path.join('.')}:${d.index}`).sort();

describe('dividers that continue one another', () => {
  it('links the top and bottom vertical dividers of a 2 × 2 layout', () => {
    expect(refs(linkedDividers(grid(), top, canvas))).toEqual(['0:0', '1:0']);
    expect(refs(linkedDividers(grid(), middle, canvas))).toEqual([':0']);
  });

  it('drags both rows when one is dragged', () => {
    const root = grid();
    const next = resizeLinked(root, top, linkedDividers(root, top, canvas), 300, canvas, true);
    expect(row(next, 0).sizes[0]).toBeCloseTo(0.3);
    expect(row(next, 1).sizes[0]).toBeCloseTo(0.3);
  });

  it('moves one divider alone when only it is given', () => {
    const root = grid();
    const next = resizeLinked(root, top, [top], 300, canvas, true);
    expect(row(next, 0).sizes[0]).toBeCloseTo(0.3);
    expect(row(next, 1).sizes[0]).toBeCloseTo(0.5);
    // No longer on one line: each moves by itself from now on.
    expect(refs(linkedDividers(next, top, canvas))).toEqual(['0:0']);
  });

  it('lands on the other row within a few pixels and moves with it after', () => {
    const apart = resizeLinked(grid(), top, [top], 300, canvas, true);
    const near = resizeLinked(apart, top, [top], 495, canvas, true);
    expect(row(near, 0).sizes[0]).toBeCloseTo(0.5);
    expect(refs(linkedDividers(near, top, canvas))).toEqual(['0:0', '1:0']);
    // Without snapping, as the keyboard moves it, the divider stops where it is put.
    const exact = resizeLinked(apart, top, [top], 495, canvas, false);
    expect(row(exact, 0).sizes[0]).toBeCloseTo(0.495);
  });

  it('stops both at the limit of the tighter one', () => {
    // The bottom row has three groups, so its first divider cannot go as far right.
    let root = grid();
    const bottomRow = row(root, 1);
    root = {
      ...(root as SplitNode),
      children: [
        row(root, 0),
        {
          ...bottomRow,
          sizes: [0.5, 0.25, 0.25],
          children: [...bottomRow.children, { type: 'group', id: 'x', tabs: [], active: '' }],
        },
      ],
    };
    const links = linkedDividers(root, top, canvas);
    expect(links).toHaveLength(2);
    const next = resizeLinked(root, top, links, 900, canvas, false);
    // The bottom pair of 750 px keeps 240 px for its second group.
    expect(row(next, 1).sizes[0]).toBeCloseTo(0.51);
    expect(row(next, 0).sizes[0]).toBeCloseTo(0.51);
  });

  it('returns both rows to equal sizes', () => {
    const root = grid();
    const moved = resizeLinked(root, top, linkedDividers(root, top, canvas), 300, canvas, false);
    const even = equalizeLinked(moved, linkedDividers(moved, top, canvas));
    expect(row(even, 0).sizes).toEqual([0.5, 0.5]);
    expect(row(even, 1).sizes).toEqual([0.5, 0.5]);
    expect(dividers(even)).toHaveLength(3);
  });
});
