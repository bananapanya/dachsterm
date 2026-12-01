import { describe, expect, it } from 'vitest';
import { lastName, mouseStep, panelKey, parentRow, treeKey, typeAhead } from './treeKeys';

const press = (
  key: string,
  more: Partial<Record<'ctrl' | 'meta' | 'alt' | 'shift', boolean>> = {},
) => ({
  key,
  ctrlKey: !!more.ctrl,
  metaKey: !!more.meta,
  altKey: !!more.alt,
  shiftKey: !!more.shift,
});

describe('treeKey', () => {
  it('moves with the arrows, Home and End, and opens and closes with the side arrows', () => {
    expect(treeKey(press('ArrowDown'), false)).toEqual({ kind: 'move', to: 'next' });
    expect(treeKey(press('ArrowUp'), false)).toEqual({ kind: 'move', to: 'previous' });
    expect(treeKey(press('Home'), false)).toEqual({ kind: 'move', to: 'first' });
    expect(treeKey(press('End'), false)).toEqual({ kind: 'move', to: 'last' });
    expect(treeKey(press('ArrowRight'), false)).toEqual({ kind: 'right' });
    expect(treeKey(press('ArrowLeft'), false)).toEqual({ kind: 'left' });
  });

  it('takes one character as a letter of a name, and Space only while typing', () => {
    expect(treeKey(press('r'), false)).toEqual({ kind: 'type', text: 'r' });
    expect(treeKey(press('R', { shift: true }), false)).toEqual({ kind: 'type', text: 'R' });
    expect(treeKey(press('ㅎ'), false)).toEqual({ kind: 'type', text: 'ㅎ' });
    expect(treeKey(press('😀'), false)).toEqual({ kind: 'type', text: '😀' });
    expect(treeKey(press(' '), false)).toBeNull();
    expect(treeKey(press(' '), true)).toEqual({ kind: 'type', text: ' ' });
  });

  it('leaves the row, the panel and the app their keys', () => {
    for (const key of ['Enter', 'Tab', 'Delete', 'Backspace', 'F2', 'Escape', 'Process'])
      expect(treeKey(press(key), false)).toBeNull();
    expect(treeKey(press('c', { ctrl: true }), false)).toBeNull();
    expect(treeKey(press('c', { meta: true }), false)).toBeNull();
    expect(treeKey(press('ArrowLeft', { alt: true }), false)).toBeNull();
    expect(treeKey(press('ArrowUp', { meta: true }), false)).toBeNull();
    expect(treeKey(press('ArrowDown', { shift: true }), false)).toBeNull();
  });
});

describe('panelKey', () => {
  it('goes up, back and forward with Alt and the arrows on every system', () => {
    for (const mac of [false, true]) {
      expect(panelKey(press('ArrowUp', { alt: true }), mac)).toBe('up');
      expect(panelKey(press('ArrowLeft', { alt: true }), mac)).toBe('back');
      expect(panelKey(press('ArrowRight', { alt: true }), mac)).toBe('forward');
      expect(panelKey(press('ArrowDown', { alt: true }), mac)).toBeNull();
    }
  });

  it('takes Command+Up and Command+[ ] on a Mac only', () => {
    expect(panelKey(press('ArrowUp', { meta: true }), true)).toBe('up');
    expect(panelKey(press('[', { meta: true }), true)).toBe('back');
    expect(panelKey(press(']', { meta: true }), true)).toBe('forward');
    expect(panelKey(press('ArrowUp', { meta: true }), false)).toBeNull();
    expect(panelKey(press('[', { meta: true }), false)).toBeNull();
  });

  it('leaves other combinations to the app, such as moving between panes', () => {
    expect(panelKey(press('ArrowLeft', { ctrl: true, alt: true }), false)).toBeNull();
    expect(panelKey(press('ArrowLeft', { meta: true, alt: true }), true)).toBeNull();
    expect(panelKey(press('ArrowUp', { alt: true, shift: true }), true)).toBeNull();
    expect(panelKey(press('ArrowUp', { ctrl: true }), true)).toBeNull();
    expect(panelKey(press('ArrowLeft'), true)).toBeNull();
  });
});

describe('typeAhead', () => {
  const labels = [
    'src',
    'README.md',
    'reports',
    'notes.txt',
    '한글폴더'.normalize('NFD'),
    'Report.pdf',
  ];

  it('finds the next name that starts with a letter, around the end', () => {
    expect(typeAhead(labels, 0, 'r')).toBe(1);
    expect(typeAhead(labels, 1, 'r')).toBe(2);
    expect(typeAhead(labels, 2, 'rr')).toBe(5);
    expect(typeAhead(labels, 5, 'r')).toBe(1);
    expect(typeAhead(labels, 0, 'x')).toBe(-1);
    expect(typeAhead([], 0, 'a')).toBe(-1);
  });

  it('narrows from the focused row as letters are added, ignoring case', () => {
    expect(typeAhead(labels, 1, 're')).toBe(1);
    expect(typeAhead(labels, 1, 'rep')).toBe(2);
    expect(typeAhead(labels, 2, 'report.')).toBe(5);
    expect(typeAhead(labels, 0, 'NOTES')).toBe(3);
  });

  it('matches an NFD name with NFC letters, and a Hangul letter with its syllable', () => {
    expect(typeAhead(labels, 0, '한글')).toBe(4);
    expect(typeAhead(labels, 0, 'ㅎ')).toBe(4);
    expect(typeAhead(labels, 0, 'ㅎㅏ')).toBe(4);
  });
});

describe('tree paths', () => {
  it('names the folder row of a nested row', () => {
    expect(parentRow('src/components/Button.tsx')).toBe('src/components');
    expect(parentRow('src')).toBeNull();
  });

  it('names the row to stand on after going up', () => {
    expect(lastName('/home/u/project')).toBe('project');
    expect(lastName('/home/u/')).toBe('u');
    expect(lastName('C:\\Users\\u')).toBe('u');
    expect(lastName('/')).toBeUndefined();
  });

  it('reads the mouse side buttons', () => {
    expect(mouseStep(3)).toBe(-1);
    expect(mouseStep(4)).toBe(1);
    expect(mouseStep(0)).toBeNull();
    expect(mouseStep(1)).toBeNull();
  });
});
