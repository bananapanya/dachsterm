import type { IDisposable, Terminal } from '@xterm/xterm';

type Core = { coreService?: { onUserInput?: (listener: () => void) => IDisposable } };

/**
 * Calls back with each piece of data the terminal sends, and whether the user produced it.
 *
 * xterm's public `onData` carries keys and pastes together with the terminal's own answers to the
 * program (cursor position, device attributes, focus and color reports). Only the user's input may
 * go to the other terminals of an input group: an answer is for the program that asked, and typed
 * into another shell it lands on that command line as text. xterm's core announces user input
 * synchronously just before the `onData` it belongs to, which this follows. Without that hook
 * (a changed xterm) everything counts as typed, as before; `inputOrigin.test.ts` fails then.
 */
export function onTerminalInput(
  terminal: Terminal,
  handle: (data: string, typed: boolean) => void,
): IDisposable {
  const core = (terminal as unknown as { _core?: Core })._core?.coreService;
  if (!core?.onUserInput) return terminal.onData((data) => handle(data, true));
  let typed = false;
  const user = core.onUserInput(() => (typed = true));
  const data = terminal.onData((value) => {
    const wasTyped = typed;
    typed = false;
    handle(value, wasTyped);
  });
  return {
    dispose: () => {
      user.dispose();
      data.dispose();
    },
  };
}
