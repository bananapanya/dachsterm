// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { buildAgentCommand } from './agentOptions';
import {
  channelChosen,
  lastChoice,
  rememberChannel,
  rememberChoice,
  startFolderProblem,
  startsOf,
} from './agentHere';

beforeEach(() => localStorage.clear());

describe('agent start from a tab', () => {
  it('offers the plain options first, then the ones last used with each agent', () => {
    expect(lastChoice('claude')).toEqual({ program: 'claude', mode: 'default', start: 'new' });
    rememberChoice({ program: 'claude', mode: 'skip', start: 'continue' });
    rememberChoice({ program: 'codex', mode: 'bypass', start: 'new' });
    expect(buildAgentCommand(lastChoice('claude'))).toBe(
      'claude --continue --dangerously-skip-permissions',
    );
    expect(buildAgentCommand(lastChoice('codex'))).toBe(
      'codex --dangerously-bypass-approvals-and-sandbox',
    );
  });

  it('falls back to the plain options for a damaged or unknown saved value', () => {
    localStorage.setItem('dachsterm.agentHere', '{"claude":{"mode":"gone","start":7}}');
    expect(lastChoice('claude')).toEqual({ program: 'claude', mode: 'default', start: 'new' });
    localStorage.setItem('dachsterm.agentHere', 'not json');
    expect(lastChoice('codex')).toEqual({ program: 'codex', mode: 'default', start: 'new' });
    rememberChoice({ program: 'codex', mode: 'auto', start: 'new' });
    expect(lastChoice('codex').mode).toBe('auto');
  });

  it('never offers a start way that needs a name', () => {
    expect(startsOf('claude').map((s) => s.id)).toEqual(['new', 'continue', 'pick']);
  });

  it('wants an absolute server folder but takes any folder of this PC', () => {
    expect(startFolderProblem(true, '')).toBeNull();
    expect(startFolderProblem(true, '/srv/app')).toBeNull();
    expect(startFolderProblem(true, 'srv/app')).not.toBeNull();
    expect(startFolderProblem(false, 'C:\\work\\app')).toBeNull();
    expect(startFolderProblem(false, 'C:\\work\nrm')).not.toBeNull();
  });

  it('remembers joining the agent channel for each agent', () => {
    expect(channelChosen('claude')).toBe(false);
    rememberChoice({ program: 'claude', mode: 'default', start: 'new', channel: true });
    expect(lastChoice('claude').channel).toBe(true);
    expect(channelChosen('claude')).toBe(true);
    expect(channelChosen('codex')).toBe(false);
    rememberChoice({ program: 'claude', mode: 'plan', start: 'new' });
    expect(lastChoice('claude')).toEqual({ program: 'claude', mode: 'plan', start: 'new' });
    localStorage.setItem('dachsterm.agentHere', '{"codex":{"channel":"yes"}}');
    expect(channelChosen('codex')).toBe(false);
    // A preset's start changes only the channel, keeping the mode chosen elsewhere.
    rememberChoice({ program: 'codex', mode: 'auto', start: 'new' });
    rememberChannel('codex', true);
    expect(lastChoice('codex')).toEqual({
      program: 'codex',
      mode: 'auto',
      start: 'new',
      channel: true,
    });
    rememberChannel('codex', false);
    expect(lastChoice('codex')).toEqual({ program: 'codex', mode: 'auto', start: 'new' });
  });
});
