import { describe, expect, it } from 'vitest';
import { keptSteps, withAgentEvent } from './chatAgents';
import type { ChatAgent } from './chatTypes';
import { ranSeconds, runGraph } from './runLanes';

const start = (agents: ChatAgent[], id: string, parent: string | null = null, now = 0) =>
  withAgentEvent(
    agents,
    { kind: 'agentStarted', id, call: `call-${id}`, role: 'Explore', task: id, parent },
    now,
  );
const finish = (agents: ChatAgent[], id: string, ok = true, now = 0) =>
  withAgentEvent(agents, { kind: 'agentFinished', id, ok, summary: '' }, now);

/** Each row as `fork a@1<0` / `join a@1>0`: the agent, its lane and the lane it came from. */
const shape = (agents: ChatAgent[]) =>
  runGraph(agents).rows.map(
    (r) => `${r.kind} ${r.agent.id}@${r.lane}${r.kind === 'fork' ? '<' : '>'}${r.from}`,
  );

describe('run graph (AC.7)', () => {
  it('puts subagents running at once side by side, and reuses a lane once one is done', () => {
    let agents = start(start([], 'a'), 'b');
    agents = finish(agents, 'a');
    agents = start(agents, 'c');
    agents = finish(finish(agents, 'b'), 'c');
    expect(shape(agents)).toEqual([
      'fork a@1<0',
      'fork b@2<0',
      'join a@1>0',
      'fork c@1<0',
      'join b@2>0',
      'join c@1>0',
    ]);
    const graph = runGraph(agents);
    expect(graph.lanes).toBe(3);
    // While b and c run, both lanes and the conversation's go past each other's rows.
    expect(graph.rows[3].through).toEqual([0, 2]);
    expect(graph.rows[4].through).toEqual([0, 1]);
  });

  it('branches a subagent started by another off that one, and joins it back there', () => {
    let agents = start([], 'a');
    agents = start(agents, 'inner', 'a');
    agents = start(agents, 'deeper', 'inner');
    agents = finish(finish(agents, 'deeper'), 'inner');
    expect(shape(agents)).toEqual([
      'fork a@1<0',
      'fork inner@2<1',
      'fork deeper@3<2',
      'join deeper@3>2',
      'join inner@2>1',
    ]);
    expect(runGraph(agents).rows.map((r) => r.depth)).toEqual([1, 2, 3, 3, 2]);
    // One whose parent the chat never saw is drawn as the conversation's.
    expect(start([], 'lost', 'gone')[0].parent).toBeNull();
  });

  it('keeps each subagent its own latest steps and how long it ran', () => {
    let agents = start(start([], 'a', null, 1000), 'b', null, 1000);
    agents = withAgentEvent(
      agents,
      { kind: 'agentStep', agent: 'a', id: 's1', name: 'Bash', summary: 'ls' },
      0,
    );
    agents = withAgentEvent(agents, { kind: 'agentStepDone', agent: 'a', id: 's1', ok: false }, 0);
    expect(agents[0].steps).toEqual([
      { call: 's1', name: 'Bash', summary: 'ls', status: 'failed' },
    ]);
    expect(agents[1].steps).toEqual([]);
    for (let i = 0; i < keptSteps + 5; i++)
      agents = withAgentEvent(
        agents,
        { kind: 'agentStep', agent: 'b', id: `x${i}`, name: 'Read', summary: '' },
        0,
      );
    expect(agents[1].steps).toHaveLength(keptSteps);
    expect(agents[1].steps[0].call).toBe('x5');
    // Steps open when it ends take its outcome; a second end changes nothing.
    agents = finish(agents, 'b', true, 4000);
    expect(agents[1].steps.every((s) => s.status === 'done')).toBe(true);
    expect(finish(agents, 'b', false, 9000)[1]).toBe(agents[1]);
    expect(ranSeconds(agents[1], 99_000)).toBe(3);
    expect(ranSeconds(agents[0], 6000)).toBe(5);
  });
});
