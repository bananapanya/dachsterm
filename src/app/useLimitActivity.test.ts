// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { limitEvents, type LimitMemory } from '../features/agentMonitor/limitAlerts';
import type { CodexUsageView, UsageView } from '../features/agentMonitor/types';
import { windowsOf } from './useLimitActivity';

const usage = (percent: number | null): UsageView => ({
  fiveHour: percent === null ? null : { usedPercentage: percent, resetsAt: 9_000 },
  sevenDay: null,
  rateLimitedUntil: null,
  source: null,
  asOf: null,
});

const codexUsage = (over: Partial<CodexUsageView> = {}): CodexUsageView => ({
  primary: null,
  secondary: null,
  asOf: null,
  source: null,
  ...over,
});

describe('limit sources', () => {
  it('takes Codex five-hour window as its own source beside Claude Code', () => {
    const reading = {
      usage: usage(40),
      codexUsage: codexUsage({
        primary: { usedPercentage: 95, windowMinutes: 300, resetsAt: 8_000 },
        secondary: { usedPercentage: 99, windowMinutes: 10_080, resetsAt: 90_000 },
      }),
    };
    expect(windowsOf(reading)).toEqual([
      {
        source: { program: 'claude', machine: '' },
        window: { usedPercentage: 40, resetsAt: 9_000 },
      },
      {
        source: { program: 'codex', machine: '' },
        window: { usedPercentage: 95, resetsAt: 8_000 },
      },
    ]);
    // The five-hour window can come second; a week alone is no five-hour window.
    const second = codexUsage({
      primary: { usedPercentage: 10, windowMinutes: 10_080, resetsAt: 90_000 },
      secondary: { usedPercentage: 91, windowMinutes: 300, resetsAt: 8_000 },
    });
    expect(windowsOf({ usage: usage(null), codexUsage: second })[1].window?.usedPercentage).toBe(
      91,
    );
    const week = codexUsage({
      primary: { usedPercentage: 99, windowMinutes: 10_080, resetsAt: 90_000 },
    });
    expect(windowsOf({ usage: usage(null), codexUsage: week })[1].window).toBeNull();
  });

  it('judges Codex apart: its crossing is told while Claude Code stays under', () => {
    let memory: LimitMemory = new Map();
    const told: string[] = [];
    const judge = (claude: number, codex: number, now: number) => {
      const reading = {
        usage: usage(claude),
        codexUsage: codexUsage({
          primary: { usedPercentage: codex, windowMinutes: 300, resetsAt: 8_000 },
        }),
      };
      for (const { source, window } of windowsOf(reading)) {
        const next = limitEvents(memory, source, window, now);
        memory = next.memory;
        told.push(...next.events.map((e) => `${e.source.program} ${e.kind}`));
      }
    };
    judge(40, 50, 1_000);
    judge(45, 92, 2_000);
    judge(46, 100, 3_000);
    expect(told).toEqual(['codex high', 'codex reached']);
  });
});
