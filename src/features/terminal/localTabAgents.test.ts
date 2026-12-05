// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { programSummaryText } from './StatusBadge';
import { ProgramStatus } from './programStatus';
import { estimateStep, LocalAgentLink, type EstimateMemory, type TabAgent } from './localTabAgents';

const call = vi.hoisted(() => vi.fn());
vi.mock('../../lib/ipc', () => ({ call }));

const agent = (status: TabAgent['status'], sessionId = 's1', waitingFor: string | null = null) => ({
  id: 't1',
  program: 'claude' as const,
  sessionId,
  status,
  waitingFor,
});

/** The states a run of readings leads to. */
function states(readings: (TabAgent | null)[]) {
  let memory: EstimateMemory = null;
  return readings.map((found) => (memory = estimateStep(memory, found))?.state ?? null);
}

describe('estimating a local agent state (AW.2)', () => {
  it('maps busy to working, waiting to blocked, and busy then idle to done', () => {
    expect(
      states([agent('idle'), agent('busy'), agent('waiting'), agent('busy'), agent('idle')]),
    ).toEqual([null, 'working', 'blocked', 'working', 'done']);
  });

  it('keeps done while idle and after the agent ends, until something else happens', () => {
    expect(states([agent('busy'), agent('idle'), agent('idle'), null, null])).toEqual([
      'working',
      'done',
      'done',
      'done',
      'done',
    ]);
    expect(states([agent('busy'), agent('idle'), agent('busy')])).toEqual([
      'working',
      'done',
      'working',
    ]);
  });

  it('shows nothing for an agent that went idle another way, ended mid-turn or writes no state', () => {
    expect(states([agent('waiting'), agent('idle')])).toEqual(['blocked', null]);
    expect(states([agent('busy'), null])).toEqual(['working', null]);
    expect(states([agent(null), agent(null)])).toEqual([null, null]);
  });

  it('starts over for another session in the same tab', () => {
    expect(states([agent('busy', 'a'), agent('idle', 'b')])).toEqual(['working', null]);
  });
});

describe('program status with an estimate', () => {
  const link = () => {
    const status = new ProgramStatus();
    return { status, link: new LocalAgentLink(status) };
  };

  it('shows the estimate, marked as one, with the agent waiting reason', () => {
    const { status, link: tab } = link();
    tab.take(agent('waiting', 's1', 'permission prompt'));
    expect(status.snapshot()).toEqual({
      state: 'blocked',
      detail: 'permission prompt',
      estimated: true,
    });
    expect(programSummaryText(status.snapshot()!)).toBe(
      '입력 대기 · permission prompt · 에이전트 세션 파일로 추정',
    );
    expect(status.agentSession()).toEqual({ program: 'claude', sessionId: 's1' });
  });

  it('steps aside for a program that reports for itself, even idle', () => {
    const { status, link: tab } = link();
    tab.take(agent('busy'));
    status.report('state=idle:app=claude-code');
    expect(status.snapshot()).toBeNull();
    tab.take(agent('waiting'));
    expect(status.snapshot()).toBeNull();
    status.report('state=working');
    expect(status.snapshot()?.state).toBe('working');
    expect(status.snapshot()?.estimated).toBeUndefined();
    status.reset();
    expect(status.agentSession()).toBeNull();
    tab.take(agent('waiting'));
    expect(status.snapshot()?.state).toBe('blocked');
  });

  it('hides a seen done like a reported one, and shows the next turn again', () => {
    const { status, link: tab } = link();
    tab.take(agent('busy'));
    tab.take(agent('idle'));
    expect(status.snapshot()?.state).toBe('done');
    status.acknowledge();
    expect(status.snapshot()).toBeNull();
    tab.take(agent('idle'));
    expect(status.snapshot()).toBeNull();
    tab.take(agent('busy'));
    expect(status.snapshot()?.state).toBe('working');
  });

  it('drops working at the shell prompt and keeps done', () => {
    const { status, link: tab } = link();
    tab.take(agent('busy'));
    status.programEnded();
    expect(status.snapshot()).toBeNull();
    tab.take(agent('busy'));
    tab.take(agent('idle'));
    status.programEnded();
    expect(status.snapshot()?.state).toBe('done');
  });
});

describe('reading the local tabs', () => {
  afterEach(() => {
    vi.useRealTimers();
    call.mockReset();
  });

  it('reads every two seconds while a tab is followed, never two at once, and stops after', async () => {
    vi.useFakeTimers();
    let answer: (value: TabAgent[]) => void = () => {};
    call.mockImplementation(() => new Promise<TabAgent[]>((resolve) => (answer = resolve)));
    const status = new ProgramStatus();
    const tab = new LocalAgentLink(status);
    tab.follow('t1');
    expect(call).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('local_tab_agents');
    // The backend is slow: no second reading while the first is out.
    await vi.advanceTimersByTimeAsync(10000);
    expect(call).toHaveBeenCalledTimes(1);
    answer([agent('busy'), { ...agent('idle', 'other'), id: 't2' }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(status.snapshot()?.state).toBe('working');
    await vi.advanceTimersByTimeAsync(2000);
    expect(call).toHaveBeenCalledTimes(2);
    answer([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(status.snapshot()).toBeNull();
    tab.follow(null);
    await vi.advanceTimersByTimeAsync(10000);
    expect(call).toHaveBeenCalledTimes(2);
  });
});
