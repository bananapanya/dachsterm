import { describe, expect, it } from 'vitest';
import { HangulReplacement } from './hangulInput';

type Step =
  | { keydown: string; keyCode: number; isComposing?: boolean }
  | { insert: string }
  | { replace: string }
  | { inputType: string; data?: string | null; isComposing?: boolean }
  | 'keyEnded'
  | 'compositionstart'
  | 'compositionend'
  | 'focusout';

/** Plays events in order and returns what reached the terminal and what xterm still saw. */
function play(steps: Step[]) {
  const state = new HangulReplacement();
  const sent: string[] = [];
  const passed: string[] = [];
  const send = (text: string | null) => {
    if (text) sent.push(text);
  };
  for (const step of steps) {
    if (step === 'keyEnded') state.keyEnded();
    else if (step === 'compositionstart') send(state.compositionStart());
    else if (step === 'compositionend') state.compositionEnd();
    else if (step === 'focusout') send(state.flush());
    else if ('keydown' in step)
      send(
        state.keydown({
          key: step.keydown,
          keyCode: step.keyCode,
          isComposing: step.isComposing ?? false,
        }),
      );
    else {
      const event =
        'insert' in step
          ? { inputType: 'insertText', data: step.insert, isComposing: false }
          : 'replace' in step
            ? { inputType: 'insertReplacementText', data: step.replace, isComposing: false }
            : { data: null, isComposing: false, ...step };
      const result = state.input(event);
      send(result.send);
      if (!result.consume) passed.push(`${event.inputType}:${event.data ?? ''}`);
    }
  }
  return { sent: sent.join(''), passed, pending: state.pending };
}

/** A key the input method handles: its text first, then its keydown. */
const ime = (key: string, input: Step | Step[]): Step[] => [
  ...(Array.isArray(input) ? input : [input]),
  { keydown: key, keyCode: 229 },
  'keyEnded',
];
/** A key the page handles itself, such as Space: its keydown, then its own input. */
const plain = (key: string, keyCode: number, data: string | null = key): Step[] => [
  { keydown: key, keyCode },
  ...(data === null ? [] : [{ insert: data }]),
  'keyEnded',
];

describe('HangulReplacement', () => {
  it('sends 가나 typed with the macOS input method in WebKit, as recorded', () => {
    const steps = [
      ...plain('a', 65),
      ...plain('b', 66),
      ...ime('ㄱ', { insert: 'ㄱ' }),
      ...ime('ㅏ', { replace: '가' }),
      ...ime('ㄴ', { replace: '간' }),
      ...ime('ㅏ', [{ replace: '가' }, { insert: '나' }]),
      { replace: '나' },
      ...plain(' ', 32),
    ];
    const { sent, passed, pending } = play(steps);
    // a, b and the space are xterm's to send; only the syllables come from here.
    expect(sent).toBe('가나');
    expect(passed).toEqual(['insertText:a', 'insertText:b', 'insertText: ']);
    expect(pending).toBeNull();
  });

  it('holds the syllable until it can no longer change', () => {
    const { sent, pending } = play([
      ...ime('ㅎ', { insert: 'ㅎ' }),
      ...ime('ㅏ', { replace: '하' }),
      ...ime('ㄴ', { replace: '한' }),
    ]);
    expect(sent).toBe('');
    expect(pending).toBe('한');
  });

  it('keeps one syllable across Shift for a double consonant', () => {
    const { sent, pending } = play([
      ...ime('ㄱ', { insert: 'ㄱ' }),
      ...ime('ㅏ', { replace: '가' }),
      { keydown: 'Shift', keyCode: 16 },
      ...ime('ㅆ', { replace: '갔' }),
    ]);
    expect(sent).toBe('');
    expect(pending).toBe('갔');
  });

  it('sends the syllable before Enter, arrows and other keys the terminal handles', () => {
    const enter = play([...ime('ㅎ', { insert: 'ㅎ' }), ...plain('Enter', 13, null)]);
    expect(enter.sent).toBe('ㅎ');
    const arrow = play([...ime('ㅎ', { insert: 'ㅎ' }), ...plain('ArrowLeft', 37, null)]);
    expect(arrow.sent).toBe('ㅎ');
  });

  it('drops the syllable that the input method erases', () => {
    const { sent, pending, passed } = play([
      ...ime('ㄱ', { insert: 'ㄱ' }),
      ...ime('Backspace', { inputType: 'deleteContentBackward' }),
    ]);
    expect(sent).toBe('');
    expect(pending).toBeNull();
    expect(passed).toEqual([]);
  });

  it('sends the syllable when focus leaves', () => {
    expect(play([...ime('ㅎ', { insert: 'ㅎ' }), 'focusout']).sent).toBe('ㅎ');
  });

  it('leaves real compositions to xterm', () => {
    const { sent, passed } = play([
      { keydown: 'Process', keyCode: 229 },
      'compositionstart',
      { inputType: 'insertCompositionText', data: 'ㅎ', isComposing: true },
      { inputType: 'insertCompositionText', data: '한', isComposing: true },
      'compositionend',
      // WebKit's committed text after the composition, which xterm has already sent.
      { inputType: 'insertText', data: '한', isComposing: false },
      'keyEnded',
    ]);
    expect(sent).toBe('');
    expect(passed).toEqual([
      'insertCompositionText:ㅎ',
      'insertCompositionText:한',
      'insertText:한',
    ]);
  });

  it('sends what it holds when a real composition starts', () => {
    const { sent } = play([...ime('ㅎ', { insert: 'ㅎ' }), 'compositionstart']);
    expect(sent).toBe('ㅎ');
  });

  it('leaves text typed with keys xterm handles alone, Hangul included', () => {
    const { sent, passed } = play([...plain('ㅎ', 71, '한')]);
    expect(sent).toBe('');
    expect(passed).toEqual(['insertText:한']);
  });
});
