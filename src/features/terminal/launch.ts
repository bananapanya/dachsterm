import type { TerminalLaunch } from '../../lib/ipc';
import { cdLine, startLine } from '../../lib/shell';
import type { TerminalSession } from './session';

/**
 * How a start command ended. `noPrompt` means nothing was typed in time and the user should run it
 * themselves, and `ended` that the tab closed or lost its connection first.
 */
export type LaunchResult = 'none' | 'sent' | 'typed' | 'noPrompt' | 'ended';

/** The parts of a tab the typed start needs, so the timing can be tested without a terminal. */
export type PromptTarget = {
  state(): { status: string; directoryHook?: string };
  /** False once the tab closes or reconnects, since a new shell must not get the command. */
  current(): boolean;
  atPrompt(): boolean;
  type(text: string): void;
};

export const launchTimes = {
  /** Sign-in, a host key question or a one-time code may come first. */
  connectMs: 180_000,
  /** The session hook types first; it gives up on its own within about 20 seconds. */
  hookMs: 40_000,
  promptMs: 10_000,
  stepMs: 100,
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Types the start line once, only at an idle prompt and only after the session hook is in, so
 * neither lands inside the other or inside a program. Without a prompt in time nothing is typed.
 */
export async function typeAtPrompt(
  target: PromptTarget,
  text: string | (() => Promise<string>),
  times = launchTimes,
): Promise<LaunchResult> {
  let deadline = Date.now() + times.connectMs;
  let phase: 'connect' | 'hook' | 'prompt' = 'connect';
  for (;;) {
    const { status, directoryHook } = target.state();
    if (!target.current() || status === 'closed' || status === 'error') return 'ended';
    const next =
      status !== 'connected' ? 'connect' : directoryHook === 'waiting' ? 'hook' : 'prompt';
    if (next !== phase) {
      phase = next;
      deadline = Date.now() + (next === 'hook' ? times.hookMs : times.promptMs);
    }
    if (phase === 'prompt' && target.atPrompt()) {
      // A line made only now, such as one that needs the connection, is made once.
      const line = typeof text === 'string' ? text : await text();
      if (!target.current()) return 'ended';
      target.type(`${line}\r`);
      return 'typed';
    }
    if (Date.now() > deadline) return 'noPrompt';
    await sleep(times.stepMs);
  }
}

/**
 * Whether a new shell waits at its prompt. The session hook reports the folder each time the
 * prompt is drawn, so a quiet terminal whose folder is known is at a prompt even when the user's
 * own prompt ends in no prompt sign, as a themed PowerShell prompt may.
 */
export const promptReady = (
  prompt: { atPrompt(): boolean; idle(): boolean },
  directory: string | null | undefined,
) => prompt.atPrompt() || (!!directory && prompt.idle());

/** How a new tab starts: a command that runs once, or only the folder its shell starts in. */
export type TabStart = {
  launch?: TerminalLaunch;
  folder?: string;
  /**
   * Makes the launch's final line once the shell waits at its prompt, as the agent channel's
   * line needs the connection (AW.10). Not used for a tmux session, which takes its line first.
   */
  ready?: (launch: TerminalLaunch) => Promise<TerminalLaunch>;
};

/** The line a plain shell gets at its first prompt for this start; empty when it gets none. */
export const firstLine = ({ launch, folder }: TabStart) =>
  launch ? startLine(launch) : folder ? cdLine(folder) : '';

/**
 * Connects a new tab and starts it. A tmux session takes a command in `connect` and types it only
 * into a session it creates; a plain shell gets the line typed at its first prompt. A folder alone
 * is one `cd` there, and only on an SSH shell the user sees: tmux may attach to a pane where a
 * program runs, the Kubernetes workspace hides its shell, and other kinds have no shell to type to.
 */
export async function connectWithLaunch(
  session: TerminalSession,
  secret: string | null,
  remember: boolean,
  start: TabStart = {},
): Promise<LaunchResult> {
  const { launch } = start;
  const { tmuxSession, workspace } = session.profile;
  if (launch && tmuxSession) {
    await session.connect(secret, remember, launch);
    return 'sent';
  }
  await session.connect(secret, remember);
  const typed = launch || (session.kind === 'ssh' && !tmuxSession && workspace !== 'kubernetes');
  const line = typed ? firstLine(start) : '';
  if (!line) return 'none';
  const { ready } = start;
  const text =
    launch && ready ? async () => firstLine({ ...start, launch: await ready(launch) }) : line;
  const id = session.connectionId;
  return typeAtPrompt(
    {
      state: session.snapshot,
      current: () => !session.disposed && session.connectionId === id,
      atPrompt: () => promptReady(session.directoryHookInstaller, session.snapshot().directory),
      type: (typed) => session.sendOwn(typed),
    },
    text,
  );
}
