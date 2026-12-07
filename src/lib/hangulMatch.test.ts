import { describe, expect, it } from 'vitest';
import { hangulIndex } from './hangulMatch';

const hangulIncludes = (text: string, word: string) => hangulIndex(text, word) >= 0;

describe('Korean matching while typing', () => {
  it('finds a word by its initial consonants', () => {
    expect(hangulIncludes('새 연결', 'ㅇㄱ')).toBe(true);
    expect(hangulIncludes('새 연결', 'ㅅ')).toBe(true);
    expect(hangulIncludes('포트 개통', 'ㄱㅌ')).toBe(true);
    expect(hangulIncludes('새 연결', 'ㅎ')).toBe(false);
    expect(hangulIncludes('연결', 'ㅇㄱㅇ')).toBe(false);
  });

  it('finds a word whose last syllable is not finished', () => {
    expect(hangulIncludes('설정', '설저')).toBe(true);
    expect(hangulIncludes('터미널', '터ㅁ')).toBe(true);
    // Only the last one: an earlier syllable is already finished.
    expect(hangulIncludes('설정', '서정')).toBe(false);
  });

  it('leaves other letters exact', () => {
    expect(hangulIncludes('git', 'gi')).toBe(true);
    expect(hangulIncludes('git', 'ㄱ')).toBe(false);
  });
});
