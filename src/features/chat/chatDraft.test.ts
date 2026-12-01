import { describe, expect, it } from 'vitest';
import { appendDraft, DraftBox } from './chatDraft';

describe('drafts for the prompt box', () => {
  it('goes after what was typed, never over it', () => {
    expect(appendDraft('', '초안')).toBe('초안');
    expect(appendDraft('  \n', '초안')).toBe('초안');
    expect(appendDraft('먼저 쓴 글\n', '초안')).toBe('먼저 쓴 글\n\n초안');
  });

  it('waits for the box, then gives each text once', () => {
    const box = new DraftBox();
    box.offer('하나');
    box.offer('둘');
    const got: string[] = [];
    const release = box.take((text) => got.push(text));
    expect(got).toEqual(['하나', '둘']);
    box.offer('셋');
    expect(got).toEqual(['하나', '둘', '셋']);

    // A box drawn again does not get the old texts a second time.
    release();
    box.offer('넷');
    const again: string[] = [];
    box.take((text) => again.push(text));
    expect(again).toEqual(['넷']);
    expect(got).toEqual(['하나', '둘', '셋']);
  });

  it('lets an older box go without dropping the newer one', () => {
    const box = new DraftBox();
    const first: string[] = [];
    const second: string[] = [];
    const releaseFirst = box.take((text) => first.push(text));
    box.take((text) => second.push(text));
    releaseFirst();
    box.offer('새 글');
    expect(first).toEqual([]);
    expect(second).toEqual(['새 글']);
  });
});
