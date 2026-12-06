import { call, desktop, errorText } from '../../lib/ipc';
import { emptyHistory, record, type ResourceHistory } from './resourceHistory';

/**
 * CPU is a percent of the whole machine and GPU of its busiest engine; both `null` until a second
 * reading gives an interval, and GPU also where the system does not tell it. GPU memory is `null`
 * where the system keeps none per process (macOS).
 */
export type Share = {
  cpu: number | null;
  memory: number;
  processes: number;
  gpu: number | null;
  gpuMemory: number | null;
};
export type Network = {
  received: number;
  sent: number;
  receivedRate: number | null;
  sentRate: number | null;
};
export type TabUsage = {
  /** The connection ID of the tab's terminal. */
  id: string;
  name: string;
  /** `local`, or the saved session's protocol. */
  kind: string;
  usage: Share | null;
  network: Network | null;
};
export type AppResourceReport = {
  at: number;
  total: Share;
  parts: { app: Share; webview: Share; shells: Share; other: Share };
  network: Network;
  tabs: TabUsage[];
};
export type AppResourceState = {
  report: AppResourceReport | null;
  error: string;
  /** The readings this window took while something showed them. */
  history: ResourceHistory;
};

/** How often the app's own use is read while something on screen shows it. */
export const POLL_MS = 2000;

export function formatBytes(n: number): string {
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export function formatRate(n: number | null): string {
  return n === null ? '—' : `${formatBytes(n)}/s`;
}

export function formatCpu(n: number | null): string {
  return n === null ? '—' : `${n.toFixed(1)}%`;
}

/** Local tabs first, heaviest first; then connections, busiest first; ties by name. */
export function sortTabs(tabs: readonly TabUsage[]): TabUsage[] {
  const weight = (t: TabUsage) =>
    t.usage ? t.usage.memory : (t.network?.received ?? 0) + (t.network?.sent ?? 0);
  return [...tabs].sort(
    (a, b) =>
      Number(!a.usage) - Number(!b.usage) || weight(b) - weight(a) || a.name.localeCompare(b.name),
  );
}

let state: AppResourceState = { report: null, error: '', history: emptyHistory() };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let pending = false;

function publish(next: AppResourceState) {
  state = next;
  for (const listener of listeners) listener();
}

async function poll() {
  // A hidden window shows nothing, so it does not measure; the next visible tick does.
  if (pending || document.hidden) return;
  pending = true;
  try {
    const report = await call<AppResourceReport>('app_resources');
    publish({ report, error: '', history: record(state.history, report) });
  } catch (e) {
    publish({ ...state, error: errorText(e) });
  } finally {
    pending = false;
  }
}

/** One reading shared by every view in the window, taken only while one of them is mounted. */
export const appResources = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    // Outside the desktop app there is no process to read.
    if (listeners.size === 1 && desktop) {
      void poll();
      timer = setInterval(() => void poll(), POLL_MS);
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        clearInterval(timer);
        timer = undefined;
      }
    };
  },
  snapshot: () => state,
};
