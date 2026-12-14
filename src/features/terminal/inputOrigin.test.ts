// @vitest-environment jsdom
import { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { onTerminalInput } from './inputOrigin';

// jsdom has no canvas and reports that on stderr. These tests never draw.
HTMLCanvasElement.prototype.getContext = (() => null) as never;

function setup() {
  const terminal = new Terminal({ cols: 80, rows: 24 });
  const seen: [string, boolean][] = [];
  const subscription = onTerminalInput(terminal, (data, typed) => seen.push([data, typed]));
  const write = (data: string) => new Promise<void>((resolve) => terminal.write(data, resolve));
  return { terminal, seen, subscription, write };
}

describe('onTerminalInput', () => {
  it('tells the terminal answers to a program from what the user typed', async () => {
    const { terminal, seen, write } = setup();
    terminal.input('ls', true);
    // A local console host asks for the cursor position; the answer is not typing.
    await write('\x1b[6n');
    // Device attributes, primary and secondary.
    await write('\x1b[c\x1b[>c');
    terminal.input('\r', true);
    expect(seen).toEqual([
      ['ls', true],
      ['\x1b[1;1R', false],
      ['\x1b[?1;2c', false],
      ['\x1b[>0;276;0c', false],
      ['\r', true],
    ]);
  });

  it('stops after dispose', () => {
    const { terminal, seen, subscription } = setup();
    subscription.dispose();
    terminal.input('x', true);
    expect(seen).toEqual([]);
  });
});
