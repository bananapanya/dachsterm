// Runs the subagent hook examples in a POSIX shell (AC.8). A `.mjs` test, like the token check,
// because it needs Node's process API, which the app's type settings leave out.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { agentHookExample } from './agentHooks';
import { subagentSignal } from './subagents';

const { hooks } = JSON.parse(agentHookExample);
const common = { session_id: 's', transcript_path: '/t.jsonl', cwd: '/w' };

function run(event, input) {
  const { command } = hooks[event][0].hooks[0];
  const done = spawnSync('/bin/sh', ['-c', command], { input: JSON.stringify(input) });
  expect(done.status).toBe(0);
  const sequence = JSON.parse(done.stdout.toString()).terminalSequence;
  expect(sequence.startsWith('\x1b]777;') && sequence.endsWith('\x07')).toBe(true);
  return subagentSignal(sequence.slice(6, -1));
}

// Windows has no `/bin/sh` for Node; the same commands were run in Git Bash by hand (verification).
describe.skipIf(process.platform === 'win32')('subagent hook examples', () => {
  // The documented input shapes (hooks reference); a plugin agent's `:` becomes `/`.
  it('print a report the tab accepts', () => {
    expect(
      run('SubagentStart', {
        ...common,
        hook_event_name: 'SubagentStart',
        agent_id: 'agent-abc123',
        agent_type: 'Explore',
      }),
    ).toEqual({ action: 'start', id: 'agent-abc123', type: 'Explore' });
    expect(
      run('SubagentStop', {
        ...common,
        hook_event_name: 'SubagentStop',
        stop_hook_active: false,
        agent_id: 'def456',
        agent_type: 'my-plugin:reviewer',
        agent_transcript_path: '/s/agent-def456.jsonl',
        last_assistant_message: 'said "agent_type": "x"; done',
      }),
    ).toEqual({ action: 'stop', id: 'def456', type: 'my-plugin/reviewer' });
  });
});
