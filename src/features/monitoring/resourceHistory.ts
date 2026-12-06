import type { AppResourceReport, Network, Share } from './resourceUsage';

/** Two minutes of readings two seconds apart. */
export const HISTORY_POINTS = 60;

/** Recent readings of one thing, oldest first. `null` where it was not known (the first reading). */
export type Trend = {
  cpu: (number | null)[];
  memory: (number | null)[];
  gpu: (number | null)[];
  received: (number | null)[];
  sent: (number | null)[];
};
export type ResourceHistory = { total: Trend; tabs: Readonly<Record<string, Trend>> };

const emptyTrend = (): Trend => ({ cpu: [], memory: [], gpu: [], received: [], sent: [] });
export const emptyHistory = (): ResourceHistory => ({ total: emptyTrend(), tabs: {} });

function push(list: readonly (number | null)[], value: number | null) {
  const next = [...list, value];
  return next.length > HISTORY_POINTS ? next.slice(next.length - HISTORY_POINTS) : next;
}

function add(trend: Trend, share: Share | null, network: Network | null): Trend {
  return {
    cpu: push(trend.cpu, share?.cpu ?? null),
    memory: push(trend.memory, share?.memory ?? null),
    gpu: push(trend.gpu, share?.gpu ?? null),
    received: push(trend.received, network?.receivedRate ?? null),
    sent: push(trend.sent, network?.sentRate ?? null),
  };
}

/** The history with one more reading. Tabs the reading no longer lists are dropped. */
export function record(history: ResourceHistory, report: AppResourceReport): ResourceHistory {
  return {
    total: add(history.total, report.total, report.network),
    tabs: Object.fromEntries(
      report.tabs.map((tab) => [
        tab.id,
        add(history.tabs[tab.id] ?? emptyTrend(), tab.usage, tab.network),
      ]),
    ),
  };
}

/** The highest known value, or null when none is known. */
export function peak(values: readonly (number | null)[]): number | null {
  let best: number | null = null;
  for (const v of values) if (v !== null && (best === null || v > best)) best = v;
  return best;
}
