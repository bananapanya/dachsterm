import { describe, expect, it, vi } from 'vitest';
import {
  connectWithLaunch,
  firstLine,
  promptReady,
  typeAtPrompt,
  type PromptTarget,
} from './launch';
import type { TerminalSession } from './session';

const times = { connectMs: 200, hookMs: 200, promptMs: 60, stepMs: 5 };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fakeTab() {
  const tab = {
    status: 'connecting',
    directoryHook: undefined as string | undefined,
    current: true,
    prompt: false,
    typed: [] as string[],
    target: {} as PromptTarget,
  };
  tab.target = {
    state: () => ({ status: tab.status, directoryHook: tab.directoryHook }),
    current: () => tab.current,
    atPrompt: () => tab.prompt,
    type: (text) => tab.typed.push(text),
  };
  return tab;
}

describe('typing a start command at the prompt', () => {
  it('waits for the connection and the session hook, then types once with Enter', async () => {
    const tab = fakeTab();
    tab.prompt = true;
    const result = typeAtPrompt(tab.target, 'cd /srv && cli', times);
    await sleep(20);
    expect(tab.typed).toEqual([]);
    tab.status = 'connected';
    tab.directoryHook = 'waiting';
    await sleep(30);
    // A prompt while the hook is being typed belongs to the hook.
    expect(tab.typed).toEqual([]);
    tab.directoryHook = undefined;
    expect(await result).toBe('typed');
    expect(tab.typed).toEqual(['cd /srv && cli\r']);
  });

  it('types nothing when no prompt appears in time', async () => {
    const tab = fakeTab();
    tab.status = 'connected';
    const started = Date.now();
    expect(await typeAtPrompt(tab.target, 'cli', times)).toBe('noPrompt');
    expect(Date.now() - started).toBeGreaterThanOrEqual(times.promptMs);
    expect(tab.typed).toEqual([]);
  });

  it('gives up without typing when the tab ends, closes or reconnects', async () => {
    for (const end of [
      (t: ReturnType<typeof fakeTab>) => (t.status = 'error'),
      (t: ReturnType<typeof fakeTab>) => (t.status = 'closed'),
      (t: ReturnType<typeof fakeTab>) => (t.current = false),
    ]) {
      const tab = fakeTab();
      const result = typeAtPrompt(tab.target, 'cli', times);
      await sleep(10);
      end(tab);
      tab.prompt = true;
      expect(await result).toBe('ended');
      expect(tab.typed).toEqual([]);
    }
  });

  it('does not wait forever for a hook or a sign-in', async () => {
    const hook = fakeTab();
    hook.status = 'connected';
    hook.directoryHook = 'waiting';
    hook.prompt = true;
    expect(await typeAtPrompt(hook.target, 'cli', times)).toBe('noPrompt');
    expect(hook.typed).toEqual([]);
    const login = fakeTab();
    expect(await typeAtPrompt(login.target, 'cli', times)).toBe('noPrompt');
  });
});

describe('a start line made at the prompt', () => {
  it('makes the line once the connection is up, and types it only into the same shell', async () => {
    const tab = fakeTab();
    tab.status = 'connected';
    tab.prompt = true;
    const made = vi.fn(async () => 'TOKEN_FROM_FILE claude');
    expect(await typeAtPrompt(tab.target, made, times)).toBe('typed');
    expect(made).toHaveBeenCalledTimes(1);
    expect(tab.typed).toEqual(['TOKEN_FROM_FILE claude\r']);
    const gone = fakeTab();
    gone.status = 'connected';
    gone.prompt = true;
    const slow = async () => {
      gone.current = false;
      return 'claude';
    };
    expect(await typeAtPrompt(gone.target, slow, times)).toBe('ended');
    expect(gone.typed).toEqual([]);
  });
});

describe('a prompt the shell reported', () => {
  const prompt = (atPrompt: boolean, idle: boolean) => ({
    atPrompt: () => atPrompt,
    idle: () => idle,
  });

  it('takes a quiet themed prompt once the hook has reported the folder', () => {
    // A themed PowerShell prompt such as "user ~\work  " ends in no prompt sign.
    expect(promptReady(prompt(false, true), 'C:\\work')).toBe(true);
    expect(promptReady(prompt(false, true), null)).toBe(false);
    expect(promptReady(prompt(false, false), 'C:\\work')).toBe(false);
    expect(promptReady(prompt(true, true), undefined)).toBe(true);
  });
});

describe('starting a new tab', () => {
  function fakeSession(kind: string, profile: object = {}) {
    const typed: string[] = [];
    const connect = vi.fn(() => Promise.resolve());
    const session = {
      kind,
      profile,
      connectionId: 'c1',
      disposed: false,
      connect,
      snapshot: () => ({ status: 'connected' }),
      directoryHookInstaller: { atPrompt: () => true, idle: () => true },
      // The start line is for this shell, never the input group.
      sendOwn: (text: string) => void typed.push(text),
    } as unknown as TerminalSession;
    return { session, typed, connect };
  }
  const folder = '/srv/my dir';

  it('types one cd at the first prompt of a plain SSH shell', async () => {
    const tab = fakeSession('ssh');
    expect(await connectWithLaunch(tab.session, null, false, { folder })).toBe('typed');
    expect(tab.typed).toEqual(["cd '/srv/my dir'\r"]);
    expect(tab.connect).toHaveBeenCalledWith(null, false);
  });

  it('types nothing for a folder where the shell is tmux, hidden or absent', async () => {
    for (const tab of [
      fakeSession('ssh', { tmuxSession: 'main' }),
      fakeSession('ssh', { workspace: 'kubernetes' }),
      fakeSession('ftp'),
      fakeSession('telnet'),
    ]) {
      expect(await connectWithLaunch(tab.session, null, false, { folder })).toBe('none');
      expect(tab.typed).toEqual([]);
      // tmux gets no command either, so an existing session is attached to as it is.
      expect(tab.connect).toHaveBeenCalledWith(null, false);
    }
  });

  it('still hands a start command to tmux and types it into a plain shell', async () => {
    const launch = { folder, command: 'cli' };
    const tmux = fakeSession('ssh', { tmuxSession: 'main' });
    expect(await connectWithLaunch(tmux.session, 's', true, { launch })).toBe('sent');
    expect(tmux.connect).toHaveBeenCalledWith('s', true, launch);
    expect(tmux.typed).toEqual([]);
    const plain = fakeSession('ssh');
    expect(await connectWithLaunch(plain.session, null, false, { launch })).toBe('typed');
    expect(plain.typed).toEqual(["cd '/srv/my dir' && cli\r"]);
  });

  it('only connects when there is nothing to start', async () => {
    const tab = fakeSession('ssh');
    expect(await connectWithLaunch(tab.session, null, false)).toBe('none');
    expect(tab.typed).toEqual([]);
  });

  it('names the line to run by hand when no prompt was found', () => {
    expect(firstLine({ folder })).toBe("cd '/srv/my dir'");
    expect(firstLine({ launch: { folder, command: 'cli' } })).toBe("cd '/srv/my dir' && cli");
    expect(firstLine({})).toBe('');
  });
});
