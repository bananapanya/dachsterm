import type { Terminal } from '@xterm/xterm';

/**
 * The Korean input method of recent macOS sends no composition events in WebKit. Each key's text
 * reaches the textarea before the key's own keydown (keyCode 229): the first jamo as `insertText`,
 * then the syllable is rewritten in place with `insertReplacementText` as more keys arrive.
 * xterm.js follows only composition events and the textarea change right after a keyCode 229
 * keydown, so it sends none of it and the terminal receives nothing.
 *
 * This keeps the syllable being written aside and sends it once it can no longer change: when the
 * next syllable starts, a key that is not part of the input method is pressed, a real composition
 * starts, or the terminal loses focus. Input methods that do send composition events, and every
 * other input, still go to xterm untouched.
 */
export class HangulReplacement {
  private held: string | null = null;
  private plainKey = false;
  private composing = false;

  /** The syllable shown but not sent yet. */
  get pending() {
    return this.held;
  }

  /** Text to send before xterm handles this key. */
  keydown(key: { key: string; keyCode: number; isComposing: boolean }): string | null {
    if (this.composing || key.isComposing || key.keyCode === 229 || modifiers.has(key.key))
      return null;
    // The input that follows in the same turn is this key's own, which xterm handles.
    this.plainKey = true;
    return this.take();
  }

  /** The key's own input has had its turn. */
  keyEnded() {
    this.plainKey = false;
  }

  /** What to do with a textarea `input` event: send this text first, and keep the event from xterm. */
  input(event: { inputType: string; data: string | null; isComposing: boolean }): {
    send: string | null;
    consume: boolean;
  } {
    const own = !this.plainKey;
    this.plainKey = false;
    if (this.composing || event.isComposing || !own) return { send: null, consume: false };
    const { inputType, data } = event;
    if (inputType === 'insertText' && data && hangul.test(data)) {
      const send = this.take();
      this.held = data;
      return { send, consume: true };
    }
    if (this.held === null) return { send: null, consume: false };
    if (inputType === 'insertReplacementText' && data) {
      this.held = data;
      return { send: null, consume: true };
    }
    if (inputType === 'deleteContentBackward') {
      this.held = null;
      return { send: null, consume: true };
    }
    // Anything else, such as punctuation from the input method, follows the syllable.
    return { send: this.take(), consume: false };
  }

  compositionStart(): string | null {
    this.composing = true;
    return this.take();
  }

  /** WebKit may follow this with the composed text as `insertText`, which xterm has sent already. */
  compositionEnd() {
    this.composing = false;
    this.plainKey = true;
  }

  /** Sends what is held, as Terminal does when the window loses focus. */
  flush(): string | null {
    return this.take();
  }

  private take() {
    const text = this.held;
    this.held = null;
    return text;
  }
}

const caretKeys = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

/**
 * In screen reader mode xterm sends these keys but leaves their default action, which moves the
 * caret inside its textarea. The next composition is then written before the caret while xterm
 * reads the composed text from the end of the textarea, so moving left and typing 다 after 한글
 * sent 글. The terminal's cursor is the program's to move; the textarea's caret stays at the end.
 */
export const movesTextareaCaret = (key: { key: string; keyCode: number; isComposing: boolean }) =>
  !key.isComposing && key.keyCode !== 229 && caretKeys.has(key.key);

/** Shift for double consonants and the like arrives between the keys of one syllable. */
const modifiers = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'FnLock', 'OS']);

/** Jamo, compatibility jamo, and syllables, including the extended jamo blocks. */
const hangul = /^[ᄀ-ᇿ㄰-㆏ꥠ-꥿가-힣ힰ-퟿]+$/u;

/**
 * Runs `HangulReplacement` for one terminal. Listeners sit on `host` in the capture phase, so they
 * run before xterm's own listeners on its textarea.
 */
export function attachHangulInput(terminal: Terminal, host: HTMLElement) {
  const state = new HangulReplacement();
  const fromTextarea = (event: Event) => event.target === terminal.textarea;
  const send = (text: string | null) => {
    if (text) terminal.input(text, true);
  };
  // Only hides what it showed: during a real composition the view is xterm's.
  let shown = false;
  const show = () => {
    if (state.pending === null && !shown) return;
    shown = state.pending !== null;
    showPending(terminal, state.pending);
  };
  const keydown = (event: KeyboardEvent) => {
    if (!fromTextarea(event)) return;
    if (movesTextareaCaret(event)) event.preventDefault();
    send(state.keydown(event));
    show();
    setTimeout(() => state.keyEnded(), 0);
  };
  const input = (event: Event) => {
    if (!fromTextarea(event)) return;
    const { inputType, data, isComposing } = event as InputEvent;
    const step = state.input({ inputType, data, isComposing });
    send(step.send);
    if (step.consume) event.stopPropagation();
    show();
  };
  const compositionstart = (event: Event) => {
    if (!fromTextarea(event)) return;
    send(state.compositionStart());
    show();
  };
  const compositionend = (event: Event) => {
    if (!fromTextarea(event)) return;
    state.compositionEnd();
    setTimeout(() => state.keyEnded(), 0);
  };
  const focusout = (event: Event) => {
    if (!fromTextarea(event)) return;
    send(state.flush());
    show();
  };
  const listeners = [
    ['keydown', keydown],
    ['input', input],
    ['compositionstart', compositionstart],
    ['compositionend', compositionend],
    ['focusout', focusout],
  ] as const;
  for (const [type, listener] of listeners)
    host.addEventListener(type, listener as EventListener, true);
  return () => {
    for (const [type, listener] of listeners)
      host.removeEventListener(type, listener as EventListener, true);
    if (shown) showPending(terminal, null);
  };
}

/**
 * Draws the held syllable at the cursor in xterm's composition view, which is otherwise used only
 * between composition events and so is free here.
 */
function showPending(terminal: Terminal, text: string | null) {
  const view = terminal.element?.querySelector<HTMLElement>('.composition-view');
  const screen = terminal.element?.querySelector<HTMLElement>('.xterm-screen');
  if (!view || !screen) return;
  const buffer = terminal.buffer.active;
  const row = buffer.baseY + buffer.cursorY - buffer.viewportY;
  if (!text || row < 0 || row >= terminal.rows) {
    view.textContent = '';
    view.classList.remove('active');
    return;
  }
  const width = screen.clientWidth / terminal.cols;
  const height = screen.clientHeight / terminal.rows;
  view.textContent = text;
  view.style.left = `${Math.min(buffer.cursorX, terminal.cols - 1) * width}px`;
  view.style.top = `${row * height}px`;
  view.style.height = `${height}px`;
  view.style.lineHeight = `${height}px`;
  view.style.fontFamily = terminal.options.fontFamily ?? '';
  view.style.fontSize = `${terminal.options.fontSize ?? 14}px`;
  view.classList.add('active');
}
