import type { tr } from '../../../lib/i18n';

export type MeasuredResponse = {
  headers: { name: string; value: string }[];
  contentType: string;
  body: string;
  encoding: 'text' | 'base64';
  bytes: number;
  truncated: boolean;
  headersTruncated: boolean;
};

export type ServerSample = {
  responseBytes?: number;
  completedMs?: number;
  response?: MeasuredResponse | null;
  index: number;
  status: number | null;
  elapsedMs: number;
  error: string | null;
  group: GroupName;
  groupElapsedMs: number;
  peakInFlight?: number;
};

export type GroupName = 'fixed' | 'baseline' | 'concurrent';
export type MeasureGroup = { group: GroupName; count: number; slots: number };
export function measureGroups(count: number, slots: number, compare: boolean): MeasureGroup[] {
  if (compare && count >= 3 && slots > 1) {
    const baseline = Math.floor(count / 2);
    return [
      { group: 'baseline', count: baseline, slots: 1 },
      { group: 'concurrent', count: count - baseline, slots: Math.min(count - baseline, slots) },
    ];
  }
  return [{ group: 'fixed', count, slots: Math.min(count, slots) }];
}

export function describePlan(groups: MeasureGroup[], t: typeof tr) {
  const last = groups[groups.length - 1];
  if (groups.length === 2) {
    const serial = groups[0].count;
    return t('api.measure.comparePlan', {
      count: serial + last.count,
      serial,
      concurrent: last.count,
      slots: last.slots,
    });
  }
  if (last.count === 1) return t('api.measure.singlePlan');
  return last.slots === 1
    ? t('api.measure.serialPlan', { count: last.count })
    : t('api.measure.fixedPlan', { count: last.count, slots: last.slots });
}

export type ServerRun = {
  archived?: boolean;
  id: string;
  url: string;
  method: string;
  count: number;
  concurrency: number;
  groups: MeasureGroup[];
  started: number;
  phase: 'running' | 'stopping' | 'stopped' | 'complete' | 'deadline' | 'failed';
  elapsedMs: number;
  samples: (ServerSample & { completedMs: number })[];
};

export const isServerError = (sample: ServerSample) =>
  sample.error !== null || sample.status === null || sample.status >= 400;

export function responsePercentiles(samples: ServerSample[]) {
  const times = samples
    .filter((s) => s.status !== null && s.error === null)
    .map((s) => s.elapsedMs)
    .sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  if (times.length === 0) return { p50: undefined, p95: undefined };
  const p50 = times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2;
  return {
    p50,
    p95: times[Math.ceil(0.95 * times.length) - 1],
  };
}

export function summarizeGroup(samples: ServerSample[]) {
  const transfers = samples.filter((sample) => sample.status !== null && !sample.error).length;
  const elapsedMs = Math.max(0, ...samples.map((sample) => sample.groupElapsedMs));
  const statuses = new Map<number, number>();
  for (const { status } of samples) {
    if (status !== null) statuses.set(status, (statuses.get(status) ?? 0) + 1);
  }
  return {
    ...responsePercentiles(samples),
    count: samples.length,
    transfers,
    peakInFlight: Math.max(0, ...samples.map((s) => s.peakInFlight ?? 0)),
    errors: samples.filter(isServerError).length,
    rps: samples.length >= 2 && elapsedMs > 0 ? (samples.length * 1000) / elapsedMs : undefined,
    statuses: [...statuses].sort(([a], [b]) => a - b),
  };
}

export function compareMedians(
  serial: ReturnType<typeof summarizeGroup>,
  concurrent: ReturnType<typeof summarizeGroup>,
) {
  if (serial.transfers < 2 || concurrent.transfers < 2) return;
  if (serial.p50 === undefined || concurrent.p50 === undefined) return;
  return {
    serialCount: serial.transfers,
    concurrentCount: concurrent.transfers,
    delta: concurrent.p50 - serial.p50,
  };
}
