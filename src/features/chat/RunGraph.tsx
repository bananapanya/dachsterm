import { tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { keptSteps } from './chatAgents';
import type { ChatAgent } from './chatTypes';
import { ranSeconds, runGraph, type GraphRow } from './runLanes';
import './runGraph.css';

/** Lane width and row height of the drawing, in pixels. */
const laneWidth = 14;
const rowHeight = 24;
const x = (lane: number) => lane * laneWidth + laneWidth / 2;

const states = {
  get running() {
    return tr('chat.chatPanels.running');
  },
  get done() {
    return tr('chat.chatPanels.completed');
  },
  get failed() {
    return tr('chat.chatPanels.failed');
  },
} as const;

function durationText(seconds: number) {
  if (seconds < 60) return tr('chat.runGraph.seconds', { seconds });
  return tr('chat.runGraph.minutesSeconds', {
    minutes: Math.floor(seconds / 60),
    seconds: seconds % 60,
  });
}

/** The lanes of one row: those running past it, and the branch it starts or ends. */
function Lanes({ row, lanes }: { row: GraphRow | null; lanes: number }) {
  const mid = rowHeight / 2;
  const through = row ? row.through : [];
  return (
    <svg
      className="run-lanes"
      width={lanes * laneWidth}
      height={rowHeight}
      viewBox={`0 0 ${lanes * laneWidth} ${rowHeight}`}
      aria-hidden="true"
    >
      {through.map((lane) => (
        <line key={lane} className="run-lane" x1={x(lane)} y1={0} x2={x(lane)} y2={rowHeight} />
      ))}
      {!row && (
        <>
          <line className="run-lane" x1={x(0)} y1={mid} x2={x(0)} y2={rowHeight} />
          <circle className="run-node main" cx={x(0)} cy={mid} r={4} />
        </>
      )}
      {row?.kind === 'fork' && (
        <>
          <path
            className="run-lane"
            d={`M ${x(row.from)} 0 Q ${x(row.lane)} 0 ${x(row.lane)} ${mid}`}
          />
          <line className="run-lane" x1={x(row.lane)} y1={mid} x2={x(row.lane)} y2={rowHeight} />
          <circle className={`run-node ${row.agent.status}`} cx={x(row.lane)} cy={mid} r={4} />
        </>
      )}
      {row?.kind === 'join' && (
        <>
          <line className="run-lane" x1={x(row.lane)} y1={0} x2={x(row.lane)} y2={mid} />
          <path
            className="run-lane"
            d={`M ${x(row.lane)} ${mid} Q ${x(row.lane)} ${rowHeight} ${x(row.from)} ${rowHeight}`}
          />
          <circle className={`run-node ${row.agent.status}`} cx={x(row.lane)} cy={mid} r={3} />
        </>
      )}
    </svg>
  );
}

/**
 * The run graph (AC.7): the conversation's agent as the first lane, each subagent branching off
 * the agent that started it and joining it again when done, side by side while they run at once.
 * Choosing a row shows that subagent's steps.
 */
export function RunGraph({ agents }: { agents: readonly ChatAgent[] }) {
  const { rows, lanes } = runGraph(agents);
  const running = agents.some((a) => a.status === 'running');
  const [chosen, setChosen] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const selected =
    agents.find((a) => a.id === chosen) ??
    [...agents].reverse().find((a) => a.status === 'running') ??
    agents.at(-1);
  return (
    <div className="run-graph">
      <ol className="run-rows" aria-label={tr('chat.runGraph.runGraph')}>
        <li className="run-row main">
          <Lanes row={null} lanes={lanes} />
          <span className="run-name">{tr('chat.runGraph.conversation')}</span>
        </li>
        {rows.map((row) => {
          const { agent } = row;
          return (
            <li key={`${row.kind}-${agent.id}`} className={`run-row ${row.kind}`}>
              <button
                type="button"
                aria-pressed={agent === selected}
                title={agent.summary || undefined}
                onClick={() => setChosen(agent.id)}
              >
                <Lanes row={row} lanes={lanes} />
                <span className="run-name">
                  <b>{agent.role}</b> {row.kind === 'fork' ? agent.task : states[agent.status]}
                </span>
                {(row.kind === 'join' || agent.status === 'running') && (
                  <span className="run-time">{durationText(ranSeconds(agent, now))}</span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {selected && (
        <section
          className="run-steps"
          aria-label={tr('chat.runGraph.steps', { role: selected.role })}
        >
          <p className="chat-popover-title">
            {tr('chat.runGraph.steps', { role: selected.role })}
            {selected.steps.length >= keptSteps && (
              <span className="chat-detail">
                {' '}
                {tr('chat.runGraph.latestOnly', { count: keptSteps })}
              </span>
            )}
          </p>
          {selected.steps.length ? (
            <ul className="chat-parts">
              {selected.steps.map((step) => (
                <li key={step.call} className={`run-step ${step.status}`}>
                  <span>
                    <b>{step.name}</b> {step.summary}
                  </span>
                  <span>{states[step.status]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="chat-popover-note">{tr('chat.runGraph.noStepsYet')}</p>
          )}
        </section>
      )}
    </div>
  );
}
