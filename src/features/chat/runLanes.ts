import type { ChatAgent } from './chatTypes';

/**
 * One row of the run graph (AC.7): a subagent branching off the lane of the agent that started it
 * (`fork`), or rejoining it when it ends (`join`). Lane 0 is the conversation's own agent. `through`
 * are the other lanes running past the row, which are drawn straight down it.
 */
export type GraphRow = {
  kind: 'fork' | 'join';
  agent: ChatAgent;
  lane: number;
  /** The lane of the agent that started it, or 0 when the conversation's agent did. */
  from: number;
  through: number[];
  /** How many subagents deep it runs. */
  depth: number;
};

export type RunGraph = { rows: GraphRow[]; lanes: number };

/**
 * Lays the subagents out in the order they started and ended. Each takes the first free lane, so
 * subagents running side by side sit side by side, and a lane is reused once its agent is done.
 */
export function runGraph(agents: readonly ChatAgent[]): RunGraph {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const marks = agents
    .flatMap((agent) => [
      { kind: 'fork' as const, agent, tick: agent.opened },
      ...(agent.closed === null ? [] : [{ kind: 'join' as const, agent, tick: agent.closed }]),
    ])
    .sort((a, b) => a.tick - b.tick);
  const laneOf = new Map<string, number>();
  const taken = new Set<number>([0]);
  const depthOf = new Map<string, number>();
  const rows: GraphRow[] = [];
  let lanes = 1;
  for (const { kind, agent } of marks) {
    const parent = agent.parent === null ? undefined : byId.get(agent.parent);
    const from = (parent && laneOf.get(parent.id)) ?? 0;
    if (kind === 'fork') {
      let lane = 1;
      while (taken.has(lane)) lane++;
      laneOf.set(agent.id, lane);
      depthOf.set(agent.id, parent ? (depthOf.get(parent.id) ?? 0) + 1 : 1);
      const through = [...taken].sort((a, b) => a - b);
      taken.add(lane);
      lanes = Math.max(lanes, lane + 1);
      rows.push({ kind, agent, lane, from, through, depth: depthOf.get(agent.id)! });
    } else {
      const lane = laneOf.get(agent.id)!;
      taken.delete(lane);
      const through = [...taken].sort((a, b) => a - b);
      laneOf.delete(agent.id);
      rows.push({ kind, agent, lane, from, through, depth: depthOf.get(agent.id) ?? 1 });
    }
  }
  return { rows, lanes };
}

/** How long a subagent ran, or has run until `now`, in whole seconds. */
export const ranSeconds = (agent: ChatAgent, now: number) =>
  Math.max(0, Math.round(((agent.until ?? now) - agent.since) / 1000));
