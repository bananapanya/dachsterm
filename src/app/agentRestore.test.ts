import { describe, expect, it } from 'vitest';
import { ProgramStatus } from '../features/terminal/programStatus';
import { agentStartOf, noteAgentStart, resumePlan, type ResumeContext } from './agentRestore';

const id = '0b6c1f2e-8d3a-4c5b-9e7f-1a2b3c4d5e6f';
const on: ResumeContext = { enabled: true, tmux: false, alive: new Set() };

describe('what a start line the app typed says about its agent', () => {
  it('reads the program, the mode of the agent start and a session it continues', () => {
    expect(agentStartOf('claude')).toEqual({ program: 'claude' });
    expect(agentStartOf('claude --settings /x/hooks.json --permission-mode plan')).toEqual({
      program: 'claude',
      mode: 'plan',
    });
    expect(agentStartOf(`claude --resume ${id} --dangerously-skip-permissions`)).toEqual({
      program: 'claude',
      session: id,
      mode: 'skip',
    });
    expect(agentStartOf(`cd '/srv/app' && codex resume ${id} --approve-for-me`)).toEqual({
      program: 'codex',
      session: id,
      mode: 'auto',
    });
    // A pick list or the latest conversation names no session.
    expect(agentStartOf('claude --resume')).toEqual({ program: 'claude' });
    expect(agentStartOf('codex resume --last')).toEqual({ program: 'codex' });
    expect(agentStartOf('npm run dev')).toBeNull();
    expect(agentStartOf('claude --resume not-a-uuid')).toEqual({ program: 'claude' });
  });

  it('notes the agent only once its line was typed or handed to tmux', () => {
    const status = new ProgramStatus();
    noteAgentStart({ programStatus: status }, { folder: '', command: 'codex' }, 'noPrompt');
    expect(status.agentRun()).toBeNull();
    noteAgentStart({ programStatus: status }, { folder: '', command: 'codex' }, 'typed');
    expect(status.agentRun()).toEqual({ program: 'codex' });
  });

  it('keeps that the agent joined the agent channel, never how', () => {
    const status = new ProgramStatus();
    const line = `claude --mcp-config 'C:\\Users\\Kim Lee\\mcp-0123456789ab.json' --resume ${id}`;
    noteAgentStart({ programStatus: status }, { folder: '', command: line }, 'typed', true);
    expect(status.agentRun()).toEqual({ program: 'claude', session: id, channel: true });
    status.reportSession({ program: 'claude', sessionId: id });
    expect(status.agentRun()).toEqual({ program: 'claude', session: id, channel: true });
    const plain = new ProgramStatus();
    noteAgentStart({ programStatus: plain }, { folder: '', command: 'codex' }, 'typed', false);
    expect(plain.agentRun()).toEqual({ program: 'codex' });
  });
});

describe('the line a restored tab types to continue its agent', () => {
  it('continues a known session by its ID, otherwise the folder’s latest conversation', () => {
    expect(resumePlan({ program: 'claude', session: id }, on)).toEqual({
      command: `claude --resume ${id}`,
      latest: false,
    });
    expect(resumePlan({ program: 'codex', session: id }, on)).toEqual({
      command: `codex resume ${id}`,
      latest: false,
    });
    expect(resumePlan({ program: 'claude' }, on)).toEqual({
      command: 'claude --continue',
      latest: true,
    });
    expect(resumePlan({ program: 'codex' }, on)).toEqual({
      command: 'codex resume --last',
      latest: true,
    });
    // Anything but a UUID is never typed.
    expect(resumePlan({ program: 'claude', session: '$(rm -rf ~)' }, on)?.command).toBe(
      'claude --continue',
    );
  });

  it('adds the mode the app started the agent in, and only a mode it knows', () => {
    expect(resumePlan({ program: 'claude', session: id, mode: 'accept-edits' }, on)?.command).toBe(
      `claude --resume ${id} --permission-mode acceptEdits`,
    );
    expect(resumePlan({ program: 'codex', mode: 'auto' }, on)?.command).toBe(
      'codex resume --last --approve-for-me',
    );
    expect(resumePlan({ program: 'claude', mode: '--yolo' }, on)?.command).toBe(
      'claude --continue',
    );
  });

  it('types nothing when off, in a tmux tab, without an agent, or for a session still running', () => {
    expect(resumePlan(undefined, on)).toBeNull();
    expect(resumePlan({ program: 'claude', session: id }, { ...on, enabled: false })).toBeNull();
    expect(resumePlan({ program: 'claude', session: id }, { ...on, tmux: true })).toBeNull();
    expect(
      resumePlan({ program: 'claude', session: id }, { ...on, alive: new Set([id]) }),
    ).toBeNull();
    // Another running session does not keep this one from continuing.
    expect(
      resumePlan({ program: 'claude', session: id }, { ...on, alive: new Set(['x']) }),
    ).not.toBeNull();
  });
});
