import { describe, expect, it } from 'vitest';
import { findItems, shownMatch, stepMatch } from './chatFind';
import type { ChatItem } from './chatTypes';

const items: ChatItem[] = [
  { kind: 'user', id: 1, text: 'README를 고쳐 줘', files: ['notes.txt'], pictures: [], after: '' },
  { kind: 'thinking', id: 2, started: 0, seconds: 3, text: '' },
  {
    kind: 'tool',
    id: 3,
    call: 't1',
    name: 'Bash',
    summary: 'cat README.md',
    edit: null,
    body: '',
    status: 'done',
    output: 'Hello readme\nsecond line',
  },
  { kind: 'agent', id: 4, text: '고쳤습니다. **Notes**도 확인했어요.', streaming: false },
  { kind: 'notice', id: 5, tone: 'info', text: '중지했습니다.' },
];

describe('finding in a conversation', () => {
  it('finds entries whatever the case, in a tool output and an attachment name too', () => {
    expect(findItems(items, 'readme')).toEqual([1, 3]);
    expect(findItems(items, 'NOTES')).toEqual([1, 4]);
    expect(findItems(items, 'second line')).toEqual([3]);
    expect(findItems(items, '중지')).toEqual([5]);
  });

  it('finds nothing for an empty query or one of spaces', () => {
    expect(findItems(items, '')).toEqual([]);
    expect(findItems(items, '   ')).toEqual([]);
  });

  it('finds Korean written the way a Mac writes file names', () => {
    const decomposed: ChatItem[] = [
      { kind: 'agent', id: 1, text: '보고서.txt'.normalize('NFD'), streaming: false },
    ];
    expect(findItems(decomposed, '보고서')).toEqual([1]);
    expect(findItems(items, '고쳐'.normalize('NFD'))).toEqual([1]);
  });

  it('reads an entry again once it changes', () => {
    const writing: ChatItem = { kind: 'agent', id: 9, text: '아직', streaming: true };
    expect(findItems([writing], '끝')).toEqual([]);
    expect(findItems([{ ...writing, text: '아직 끝' }], '끝')).toEqual([9]);
  });
});

describe('stepping through matches', () => {
  it('starts at the newest and goes round at either end', () => {
    expect(stepMatch([1, 3, 7], null, false)).toBe(7);
    expect(stepMatch([1, 3, 7], 7, false)).toBe(1);
    expect(stepMatch([1, 3, 7], 1, false)).toBe(3);
    expect(stepMatch([1, 3, 7], 1, true)).toBe(7);
    expect(stepMatch([1, 3, 7], 3, true)).toBe(1);
  });

  it('has nothing to step to without matches, and leaves a match that is gone', () => {
    expect(stepMatch([], 3, false)).toBeNull();
    expect(stepMatch([1, 3], 9, false)).toBe(3);
  });

  it('shows the chosen match while it matches, else the newest', () => {
    expect(shownMatch([1, 3, 7], 3)).toBe(3);
    expect(shownMatch([1, 3, 7], 4)).toBe(7);
    expect(shownMatch([1, 3, 7], null)).toBe(7);
    expect(shownMatch([], 3)).toBeNull();
  });
});
