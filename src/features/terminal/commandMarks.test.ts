// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import {
  CommandMarks,
  commandDuration,
  commandNotice,
  isLongCommand,
  parseBranchReport,
  parseCommandMark,
  promptJumpKey,
  promptTarget,
} from './commandMarks';
import { saveTerminalPreferences } from './preferences';

/** Just enough of xterm: a cursor, line text and markers that can be trimmed. */
function fakeTerminal() {
  const lines = new Map<number, string>();
  const wrapped = new Set<number>();
  const buffer = {
    type: 'normal',
    baseY: 0,
    cursorY: 0,
    cursorX: 0,
    viewportY: 0,
    length: 0,
    getLine: (y: number) => ({
      isWrapped: wrapped.has(y),
      translateToString: (trim: boolean, start = 0) => {
        const text = (lines.get(y) ?? '').slice(start);
        return trim ? text.trimEnd() : text;
      },
    }),
  };
  const markers: { id: number; line: number; dispose(): void }[] = [];
  const terminal = {
    buffer: { active: buffer },
    scrolled: [] as (number | 'bottom')[],
    registerMarker(offset = 0) {
      const disposers: (() => void)[] = [];
      const marker = {
        id: markers.length + 1,
        line: buffer.baseY + buffer.cursorY + offset,
        onDispose: (fn: () => void) => disposers.push(fn),
        dispose() {
          marker.line = -1;
          disposers.forEach((fn) => fn());
        },
      };
      markers.push(marker);
      return marker;
    },
    scrollToLine(line: number) {
      terminal.scrolled.push(line);
    },
    scrollToBottom() {
      terminal.scrolled.push('bottom');
    },
  };
  return { terminal, buffer, lines, wrapped, markers };
}

function setup(replaying = false) {
  const fake = fakeTerminal();
  const finished = vi.fn();
  const marks = new CommandMarks(fake.terminal as unknown as Terminal, {
    replaying: () => replaying,
    finished,
  });
  const at = (y: number, x = 0) => {
    fake.buffer.cursorY = y;
    fake.buffer.cursorX = x;
  };
  return { ...fake, marks, finished, at };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  saveTerminalPreferences({ longCommandNotify: 30 });
});
afterEach(() => vi.useRealTimers());

describe('branch reports', () => {
  it('reads the name, empty outside a repository, and leaves other OSC 777 text alone', () => {
    expect(parseBranchReport('DachsTerm;branch;main')).toBe('main');
    expect(parseBranchReport('DachsTerm;branch;feature/한글')).toBe('feature/한글');
    expect(parseBranchReport('DachsTerm;branch;')).toBe('');
    expect(parseBranchReport('DachsTerm;program;vim')).toBeNull();
    expect(parseBranchReport('notify;a;b')).toBeNull();
  });

  it('drops control characters and cuts a very long name', () => {
    expect(parseBranchReport('DachsTerm;branch;a\x1b]0;b\x07c\x7f\x9cd')).toBe('a]0;bcd');
    expect(parseBranchReport(`DachsTerm;branch;${'가'.repeat(300)}`)).toBe('가'.repeat(200));
  });

  it('keeps the report and tells listeners, but not while old output replays', () => {
    const live = setup();
    const heard: string[] = [];
    live.marks.onBranch((branch) => heard.push(branch));
    expect(live.marks.reportBranch('DachsTerm;branch;main')).toBe(true);
    expect(live.marks.branch).toBe('main');
    expect(heard).toEqual(['main']);
    expect(live.marks.reportBranch('notify;a;b')).toBe(false);

    const replay = setup(true);
    replay.marks.onBranch((branch) => heard.push(branch));
    expect(replay.marks.reportBranch('DachsTerm;branch;old')).toBe(true);
    expect(replay.marks.branch).toBeNull();
    expect(heard).toEqual(['main']);
  });
});

describe('waiting prompt', () => {
  it('waits from the prompt until the command starts, and says when that changes', () => {
    const { marks, at } = setup();
    const changed = vi.fn();
    marks.subscribe(changed);
    expect(marks.promptWaiting).toBe(false);
    at(4);
    vi.setSystemTime(5000);
    marks.handle('A');
    expect(marks.promptWaiting).toBe(true);
    expect(marks.promptLine).toBe(4);
    expect(marks.promptAt).toBe(5000);
    expect(changed).toHaveBeenCalledTimes(1);
    marks.handle('C');
    expect(marks.promptWaiting).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('knows whether the shell reports prompts at all', () => {
    const { marks } = setup();
    expect(marks.reportsPrompts).toBe(false);
    marks.handle('A');
    expect(marks.reportsPrompts).toBe(true);
  });

  it('sees text left on the prompt line, also where the shell reports command starts', () => {
    const { marks, lines, at } = setup();
    marks.handle('A');
    marks.handle('C');
    marks.handle('D;0');
    marks.handle('A');
    at(0, 2);
    lines.set(0, '$ ');
    expect(marks.promptHasText).toBe(false);
    marks.input('g');
    lines.set(0, '$ g');
    at(0, 3);
    expect(marks.promptHasText).toBe(true);
    // Erased again, the line is free, however it was typed.
    lines.set(0, '$ ');
    at(0, 2);
    expect(marks.promptHasText).toBe(false);
  });

  it('counts a command the app typed as started, once', () => {
    const { marks, at } = setup();
    at(3);
    marks.handle('A');
    marks.typedCommand();
    expect(marks.promptWaiting).toBe(false);
    // The shell's own report of the same command changes nothing.
    marks.handle('C');
    expect(marks.promptWaiting).toBe(false);
    marks.handle('D;2');
    expect(marks.failedLines()).toMatchObject([{ line: 3, exit: 2 }]);
    marks.handle('A');
    expect(marks.promptWaiting).toBe(true);
  });

  it('ends at Enter where the shell reports no command start, not at an empty line', () => {
    const { marks, lines, at } = setup();
    marks.handle('A');
    at(0, 2);
    lines.set(0, '$ ');
    marks.input('\r');
    expect(marks.promptWaiting).toBe(true);
    marks.input('ls\r');
    expect(marks.promptWaiting).toBe(false);
  });

  it('does not wait on the alternate screen', () => {
    const { marks, buffer } = setup();
    marks.handle('A');
    buffer.type = 'alternate';
    expect(marks.promptWaiting).toBe(false);
  });
});

describe('command marks', () => {
  it('reads A, C and D with its code, and nothing else', () => {
    expect(parseCommandMark('A')).toEqual({ kind: 'A' });
    expect(parseCommandMark('A;cl=m')).toEqual({ kind: 'A' });
    expect(parseCommandMark('C')).toEqual({ kind: 'C' });
    expect(parseCommandMark('D;2')).toEqual({ kind: 'D', exit: 2 });
    expect(parseCommandMark('D')).toEqual({ kind: 'D', exit: 0 });
    expect(parseCommandMark('D;x')).toEqual({ kind: 'D', exit: 0 });
    expect(parseCommandMark('B')).toBeNull();
    expect(parseCommandMark('P;k=v')).toBeNull();
  });

  it('marks the failed command line that the shell reported', () => {
    const { marks, at, finished } = setup();
    at(3);
    marks.handle('A');
    at(4);
    marks.handle('C');
    vi.setSystemTime(40_000);
    at(9);
    marks.handle('D;2');
    // C arrives on the line under the command.
    expect(marks.failedLines()).toMatchObject([{ line: 3, exit: 2 }]);
    expect(finished).toHaveBeenCalledWith(2, 40_000);
  });

  it('ignores the code an empty line repeats', () => {
    const { marks, at } = setup();
    marks.handle('A');
    marks.handle('C');
    marks.handle('D;1');
    at(2);
    marks.handle('A');
    marks.handle('D;1');
    expect(marks.failedLines()).toHaveLength(1);
  });

  it('notifies only long commands, never during a replay, and not when turned off', () => {
    const short = setup();
    short.marks.handle('A');
    short.marks.handle('C');
    vi.setSystemTime(29_000);
    short.marks.handle('D;0');
    expect(short.finished).not.toHaveBeenCalled();
    vi.setSystemTime(0);
    const replay = setup(true);
    replay.marks.handle('A');
    replay.marks.handle('C');
    vi.setSystemTime(60_000);
    replay.marks.handle('D;1');
    expect(replay.finished).not.toHaveBeenCalled();
    expect(replay.marks.failedLines()).toHaveLength(1);
    saveTerminalPreferences({ longCommandNotify: 0 });
    expect(isLongCommand(3_600_000, 0)).toBe(false);
    expect(isLongCommand(30_000, 30)).toBe(true);
  });

  it('takes the Enter typed at the prompt when the shell does not report starts', () => {
    const { marks, at, lines, finished } = setup();
    at(0, 10);
    lines.set(0, 'bash-3.2$ ');
    marks.handle('A');
    marks.input('\r');
    marks.handle('D;1');
    expect(marks.failedLines()).toEqual([]);
    at(1, 10);
    marks.handle('A');
    marks.input('m');
    lines.set(1, 'bash-3.2$ make');
    at(1, 14);
    marks.input('\r');
    vi.setSystemTime(31_000);
    at(5);
    marks.handle('D;2');
    expect(marks.failedLines()).toMatchObject([{ line: 1, exit: 2 }]);
    expect(finished).toHaveBeenCalledWith(2, 31_000);
  });

  it('counts a pasted command before its echo arrives, and no Enter inside a program', () => {
    const { marks, at, buffer } = setup();
    at(0, 2);
    marks.handle('A');
    marks.input('false\r');
    marks.handle('D;1');
    expect(marks.failedLines()).toHaveLength(1);
    at(1, 2);
    marks.handle('A');
    buffer.type = 'alternate';
    marks.input('x\r');
    buffer.type = 'normal';
    marks.handle('D;1');
    expect(marks.failedLines()).toHaveLength(1);
  });

  it('stops using Enter once the shell reports starts', () => {
    const { marks, at } = setup();
    marks.handle('A');
    marks.handle('C');
    marks.handle('D;0');
    at(2, 2);
    marks.handle('A');
    marks.input('make\r');
    marks.handle('D;2');
    expect(marks.failedLines()).toEqual([]);
  });

  it('forgets marks trimmed out of the scrollback', () => {
    const { marks, at, markers } = setup();
    expect(marks.hasFailures).toBe(false);
    marks.handle('A');
    marks.handle('C');
    at(1);
    marks.handle('D;1');
    const [failure] = marks.failedLines();
    expect(marks.hasFailures).toBe(true);
    markers[0].dispose();
    expect(marks.hasFailures).toBe(false);
    expect(marks.failedById(failure.id)).toBeNull();
    expect(marks.failedLines()).toEqual([]);
    expect(marks.jump(-1)).toBe(false);
  });

  it('only returns failures inside the requested viewport', () => {
    const { marks, at } = setup();
    for (const y of [0, 1, 3, 4]) {
      at(y);
      marks.handle('A');
      at(y + 1);
      marks.handle('C');
      marks.handle('D;2');
    }
    expect(marks.failedLines(1, 4).map((mark) => mark.line)).toEqual([1, 3]);
    expect(marks.failedLines(5, 10)).toEqual([]);
  });

  it('jumps between prompts from the top of the view', () => {
    const { marks, at, buffer, terminal } = setup();
    for (const y of [0, 10, 20]) {
      at(y);
      marks.handle('A');
    }
    buffer.viewportY = 15;
    expect(marks.jump(-1)).toBe(true);
    marks.jump(1);
    buffer.viewportY = 20;
    marks.jump(1);
    expect(terminal.scrolled).toEqual([10, 20, 'bottom']);
    expect(promptTarget([0, 10], 0, -1)).toBeUndefined();
  });

  it('uses Ctrl or Cmd with Shift and an up or down arrow', () => {
    const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);
    expect(promptJumpKey(key({ code: 'ArrowUp', ctrlKey: true, shiftKey: true }))).toBe(-1);
    expect(promptJumpKey(key({ code: 'ArrowDown', metaKey: true, shiftKey: true }))).toBe(1);
    expect(promptJumpKey(key({ code: 'ArrowUp', ctrlKey: true, altKey: true }))).toBeNull();
    expect(
      promptJumpKey(key({ code: 'ArrowUp', ctrlKey: true, shiftKey: true, altKey: true })),
    ).toBeNull();
    expect(promptJumpKey(key({ code: 'ArrowUp', shiftKey: true }))).toBeNull();
    expect(promptJumpKey(key({ code: 'ArrowLeft', ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it('keeps later commands out of the draft when the failed command printed nothing', () => {
    const { marks, at, lines, buffer } = setup();
    const screen = ['$ false', '$ echo unrelated', 'unrelated'];
    screen.forEach((text, y) => lines.set(y, text));
    buffer.length = screen.length;
    marks.handle('A');
    at(1);
    marks.handle('C');
    marks.handle('D;1');
    marks.handle('A');
    expect(marks.failedById(marks.failedLines()[0].id)).toEqual({
      command: '$ false',
      exit: 1,
      output: '',
    });
  });

  it('follows the selected failure when its markers move during scrolling', () => {
    const { marks, at, lines, markers, buffer } = setup();
    at(1);
    marks.handle('A');
    at(2);
    marks.handle('C');
    marks.handle('D;2');
    const [selected] = marks.failedLines();
    for (const marker of markers) marker.line--;
    lines.set(0, '$ make');
    lines.set(1, 'error');
    buffer.length = 2;
    expect(marks.failedById(selected.id)).toEqual({ command: '$ make', exit: 2, output: 'error' });
  });

  it('reads a failed command and its output up to the next prompt', () => {
    const { marks, at, lines, wrapped, buffer, markers } = setup();
    const screen = ['$ make', 'cc main.c', 'main.c:3: error  ', '', '$ ls', 'a  b'];
    screen.forEach((text, y) => lines.set(y, text));
    buffer.length = screen.length;
    at(0);
    marks.handle('A');
    at(1);
    marks.handle('C');
    marks.handle('D;2');
    at(4);
    marks.handle('A');
    const [first] = marks.failedLines();
    expect(marks.failedById(first.id)).toEqual({
      command: '$ make',
      exit: 2,
      output: 'cc main.c\nmain.c:3: error',
    });
    // Only a failed mark has a command to read.
    expect(marks.failedById(markers[2].id)).toBeNull();
    buffer.type = 'alternate';
    expect(marks.failedById(first.id)).toBeNull();
    buffer.type = 'normal';

    // A long command wraps over rows, and the last command reads to the end of the buffer.
    lines.set(5, '$ very long com');
    lines.set(6, 'mand --flag');
    lines.set(7, 'no such flag');
    wrapped.add(6);
    buffer.length = 8;
    // The shell marks the row under the command, so the mark sits on the last wrapped row.
    at(7);
    marks.handle('C');
    marks.handle('D;64');
    const second = marks.failedLines()[1];
    expect(second).toMatchObject({ line: 6, exit: 64 });
    expect(marks.failedById(second.id)).toEqual({
      command: '$ very long command --flag',
      exit: 64,
      output: 'no such flag',
    });
  });

  it('describes a finished command without its text', () => {
    expect(commandDuration(45_000)).toBe('45초');
    expect(commandDuration(185_000)).toBe('3분 5초');
    expect(commandDuration(3_720_000)).toBe('1시간 2분');
    expect(commandNotice(0, 31_000)).toBe('31초 걸림');
    expect(commandNotice(2, 31_000)).toBe('종료 코드 2 · 31초');
  });
});
