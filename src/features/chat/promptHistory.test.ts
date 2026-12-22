import { describe, expect, it } from 'vitest';
import type { ChatItem } from './chatTypes';
import { recallStep, sentTexts } from './promptHistory';

const user = (id: number, text: string): ChatItem => ({
  kind: 'user',
  id,
  text,
  files: [],
  pictures: [],
  after: '',
});
const box = (text: string, caret = text.length) => ({ text, from: caret, to: caret });

describe('going back through sent messages', () => {
  it('lists what was sent, oldest first, without repeats in a row or empty ones', () => {
    const items: ChatItem[] = [
      user(1, '하나'),
      { kind: 'agent', id: 2, text: '답', streaming: false },
      user(3, '하나'),
      user(4, ' '),
      user(5, '둘'),
      user(6, '하나'),
    ];
    expect(sentTexts(items)).toEqual(['하나', '둘', '하나']);
  });

  it('goes back from an empty box and stops at the oldest', () => {
    const sent = ['하나', '둘'];
    const first = recallStep(sent, null, box(''), true);
    expect(first).toEqual({ text: '둘', recall: { at: 1, kept: '' } });
    const second = recallStep(sent, first!.recall, box('둘'), true);
    expect(second).toEqual({ text: '하나', recall: { at: 0, kept: '' } });
    expect(recallStep(sent, second!.recall, box('하나'), true)).toBeNull();
  });

  it('leaves the arrow keys to a box with words in it', () => {
    expect(recallStep(['하나'], null, box('쓰는 중'), true)).toBeNull();
    expect(recallStep(['하나'], null, box(''), false)).toBeNull();
    expect(recallStep([], null, box(''), true)).toBeNull();
  });

  it('comes forward again and gives back what was typed', () => {
    const sent = ['하나', '둘'];
    const recall = { at: 0, kept: '' };
    expect(recallStep(sent, recall, box('하나'), false)).toEqual({
      text: '둘',
      recall: { at: 1, kept: '' },
    });
    expect(recallStep(sent, { at: 1, kept: '' }, box('둘'), false)).toEqual({
      text: '',
      recall: null,
    });
  });

  it('moves the caret within a recalled message of several lines first', () => {
    const sent = ['첫 줄\n둘째 줄', '끝'];
    const recall = { at: 0, kept: '' };
    // The caret is on the second line: Up is the box's own key.
    expect(recallStep(sent, recall, box(sent[0]), true)).toBeNull();
    // On the first line, Down is.
    expect(recallStep(sent, recall, box(sent[0], 1), false)).toBeNull();
    expect(recallStep(sent, recall, box(sent[0]), false)?.text).toBe('끝');
  });
});
