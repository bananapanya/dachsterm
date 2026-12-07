export type ServerSample = {
  index: number;
  status: number | null;
  elapsedMs: number;
  error: string | null;
  group: GroupName;
  groupElapsedMs: number;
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

export type ServerRun = {
  id: string;
  url: string;
  method: string;
  count: number;
  concurrency: number;
  groups: MeasureGroup[];
  started: number;
  phase: 'running' | 'stopping' | 'stopped' | 'complete' | 'failed';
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
  const percentile = (ratio: number) => times[Math.ceil(ratio * times.length) - 1];
  return { p50: percentile(0.5), p95: percentile(0.95) };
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
    transfers,
    errors: samples.filter(isServerError).length,
    rps: samples.length >= 2 && elapsedMs > 0 ? (samples.length * 1000) / elapsedMs : undefined,
    statuses: [...statuses].sort(([a], [b]) => a - b),
  };
}
