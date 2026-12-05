import { describe, expect, it } from 'vitest';
import { tmuxSettingsExample } from './agentHooks';
import { agentSessionSignal, hookStatus, isAgentSessionReport } from './programStatus';
import { isSubagentReport, subagentSignal } from './subagents';

/**
 * What the status hooks print (the `agent-monitor` crate's `setup::hooks`, whose tests run them in
 * `sh` and PowerShell and expect exactly these). The tab must read each of them.
 */
const printed = {
  status: ['working', 'blocked', 'done', 'error'].map((s) => `DachsTerm;status;${s}`),
  session: 'DachsTerm;agent;session;claude;0b5c5d55-2f86-4a39-9c39-3b1f6b2b7d11',
  subagents: [
    'DachsTerm;agent;start;agent-abc123;my-plugin/reviewer',
    'DachsTerm;agent;stop;agent-abc123;my-plugin/reviewer',
  ],
};

describe('agent status hooks', () => {
  it('prints reports the tab reads', () => {
    expect(printed.status.map(hookStatus)).toEqual(['working', 'blocked', 'done', 'error']);
    expect(isAgentSessionReport(printed.session)).toBe(true);
    expect(agentSessionSignal(printed.session)).toEqual({
      program: 'claude',
      sessionId: '0b5c5d55-2f86-4a39-9c39-3b1f6b2b7d11',
    });
    expect(printed.subagents.map(subagentSignal)).toEqual([
      { action: 'start', id: 'agent-abc123', type: 'my-plugin/reviewer' },
      { action: 'stop', id: 'agent-abc123', type: 'my-plugin/reviewer' },
    ]);
    // The session report shares the subagent prefix, so the tab reads it first.
    expect(isSubagentReport(printed.session)).toBe(true);
    expect(subagentSignal(printed.session)).toBeNull();
  });

  it('asks for the tmux settings the verification used', () => {
    expect(tmuxSettingsExample).toContain('set -g allow-passthrough on');
    expect(tmuxSettingsExample).toContain('set -s extended-keys on');
  });
});
