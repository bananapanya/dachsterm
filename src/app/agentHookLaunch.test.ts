import { describe, expect, it, vi } from 'vitest';
import type { LaunchHooks } from '../lib/agentLine';
import { hookedLaunch } from './agentHookLaunch';

const hooks: LaunchHooks = { file: 'C:\\data\\hooks.json', sh: '{"hooks":{}}', powershell: '{}' };

describe('a start with the status hooks', () => {
  it('asks for the hooks only for Claude Code', async () => {
    const ask = vi.fn(async () => hooks);
    const codex = { folder: '/srv', command: 'codex resume --last' };
    expect(await hookedLaunch(codex, { shell: 'posix', remote: true }, ask)).toBe(codex);
    expect(ask).not.toHaveBeenCalled();
  });

  it('puts the hooks in the line for the shell it is typed at, and keeps the folder', async () => {
    const ask = async () => hooks;
    expect(
      await hookedLaunch(
        { folder: '/srv', command: 'claude' },
        { shell: 'posix', remote: true },
        ask,
      ),
    ).toEqual({ folder: '/srv', command: `claude --settings '{"hooks":{}}'` });
    expect(
      await hookedLaunch({ folder: '', command: 'claude' }, { shell: 'cmd', remote: false }, ask),
    ).toEqual({ folder: '', command: 'claude --settings C:\\data\\hooks.json' });
  });

  it('starts the agent as asked when the hooks cannot be had', async () => {
    const launch = { folder: '', command: 'claude --continue' };
    const where = { shell: 'powershell', remote: false } as const;
    expect(await hookedLaunch(launch, where, async () => null)).toBe(launch);
  });
});
