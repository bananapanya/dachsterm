import type { ChatAgent, ChatEvent } from './chatTypes';

type AgentEvent = Extract<
  ChatEvent,
  { kind: 'agentStarted' | 'agentFinished' | 'agentStep' | 'agentStepDone' }
>;

/** Steps kept for each subagent: its latest ones, which is what its run graph row shows. */
export const keptSteps = 200;

/** The next place among the subagents' starts and ends. */
const nextTick = (agents: readonly ChatAgent[]) =>
  1 + agents.reduce((last, a) => Math.max(last, a.opened, a.closed ?? 0), 0);

function changed(agents: ChatAgent[], id: string, change: (agent: ChatAgent) => ChatAgent) {
  const at = agents.findIndex((agent) => agent.id === id);
  if (at < 0) return agents;
  const next = agents.slice();
  next[at] = change(agents[at]);
  return next;
}

/** A chat's subagents after one of their events (AC.7). `now` times their runs. */
export function withAgentEvent(agents: ChatAgent[], event: AgentEvent, now: number): ChatAgent[] {
  switch (event.kind) {
    case 'agentStarted': {
      const { id, call, role, task, parent } = event;
      // Known parents only: one the chat never saw start is drawn as the conversation's.
      const known = parent !== null && agents.some((a) => a.id === parent) ? parent : null;
      return [
        ...agents,
        {
          id,
          call,
          role,
          task,
          parent: known,
          status: 'running',
          summary: '',
          steps: [],
          opened: nextTick(agents),
          closed: null,
          since: now,
          until: null,
        },
      ];
    }
    case 'agentFinished':
      return changed(agents, event.id, (agent) =>
        agent.closed !== null
          ? agent
          : {
              ...agent,
              status: event.ok ? 'done' : 'failed',
              summary: event.summary,
              closed: nextTick(agents),
              until: now,
              // Steps still open when it ended will not say how they went.
              steps: agent.steps.map((s) =>
                s.status === 'running' ? { ...s, status: event.ok ? 'done' : 'failed' } : s,
              ),
            },
      );
    case 'agentStep':
      return changed(agents, event.agent, (agent) => ({
        ...agent,
        steps: [
          ...agent.steps.slice(-(keptSteps - 1)),
          { call: event.id, name: event.name, summary: event.summary, status: 'running' },
        ],
      }));
    case 'agentStepDone':
      return changed(agents, event.agent, (agent) => ({
        ...agent,
        steps: agent.steps.map((s) =>
          s.call === event.id ? { ...s, status: event.ok ? 'done' : 'failed' } : s,
        ),
      }));
  }
}
