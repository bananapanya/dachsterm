import { call } from '../../../lib/ipc';
import type { TreeItem } from '../collections/model';

export type Stage = { seconds: number; target: number; ramp: boolean };
export type Scenario = { name: string; weight: number; requests: string[] };
export const templates = ['smoke', 'load', 'stress', 'spike', 'soak', 'limit'] as const;
export type Template = (typeof templates)[number];
export const metricKeys = [
  'p50',
  'p90',
  'p95',
  'p99',
  'mean',
  'max',
  'errorPercent',
  'rps',
  'baselineP95',
] as const;
export type Criterion = {
  path: string;
  metric: (typeof metricKeys)[number];
  op: 'lt' | 'lte' | 'gt' | 'gte';
  value: number;
  stop: boolean;
  graceSeconds: number;
};
export type Verdict = { actual: number | null; passed: boolean | null; stopped: boolean };
export type Sample = {
  at: number;
  request: string;
  status: number;
  elapsedMs: number;
  rawMs: number;
  bytes: number;
  error?: string;
};
export type WaitSetting = {
  mode: 'none' | 'fixed' | 'uniform' | 'normal';
  value: number;
  spread: number;
};
export type Spec = {
  thinkMode?: WaitSetting['mode'];
  thinkOverrides?: Record<string, WaitSetting>;
  criteria?: Criterion[];
  rawSamples?: boolean;
  format: 1;
  template: Template;
  mock: string;
  model: 'open' | 'closed';
  stages: Stage[];
  scenarios: Scenario[];
  maxUsers: number;
  warmupSeconds: number;
  environment?: string;
  dataFile?: string;
  thinkMs?: number;
  maxThinkMs?: number;
  pacingMs?: number;
  timeoutMs?: number;
  dataMode?: 'sequential' | 'random' | 'unique';
  dataEnd?: 'wrap' | 'stop';
  limit?: { p95Ms: number; errorPercent: number; minSamples: number };
  monitors?: { profileId: string; namespace?: string }[];
};
export type Metric = {
  count: number;
  errors: number;
  bytes: number;
  sentBytes: number;
  mean: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
  p999: number;
  max: number;
  rawP95: number;
  raw?: Record<'p50' | 'p75' | 'p90' | 'p95' | 'p99' | 'p999' | 'max' | 'mean', number>;
  statuses: Record<string, number>;
  histogram: [number, number][];
  errorTypes: Record<string, number>;
};
export type StageResult = {
  target: number;
  rps: number;
  p95: number;
  errorPercent: number;
  passed: boolean | null;
  elapsed: number;
};
export type Point = {
  capacity?: StageResult[];
  criteria?: Verdict[];
  errorSamples?: Record<string, { first: Sample[]; recent: Sample[] }>;
  rawSamples?: { written: number; dropped: number; enabled: boolean };
  observers?: Observation[];
  id: string;
  elapsed: number;
  phase: 'running' | 'paused' | 'stopped' | 'finished' | 'failed';
  interval: Metric;
  byRequestInterval: Record<string, Metric>;
  active: number;
  target: number;
  missed: number;
  generator?: { cpu: number | null; memory: number; sockets: number };
  limit?: { target: number; reason: string; lastPassed?: number };
  message?: string;
};
export type Event = Point & { total: Metric; requests: Record<string, Metric> };
export type Observation = {
  podCount?: number;
  profileId: string;
  name: string;
  namespace?: string | null;
  at?: number;
  cpu?: number | null;
  memoryUsed?: number;
  memoryTotal?: number;
  rx?: number | null;
  tx?: number | null;
  load?: string;
  disks?: { mount: string; used: number; total: number }[];
  pods: { name: string; cpuMillis: number | null; memoryBytes: number | null; restarts: number }[];
  error?: string | null;
  podError?: string | null;
};
export type Summary = {
  id: string;
  started: number;
  name: string;
  spec: Spec;
  version: string;
  scope: string;
  final: Event;
  timelineTruncated?: boolean;
};
export type RecordData = { summary: Summary; events: Point[] };
export type History = { items: Summary[]; baseline: string | null };
export type Snapshot = { document: Spec; revision: string };
export const finished = (phase: Point['phase']) =>
  ['stopped', 'finished', 'failed'].includes(phase);
export const query = <T>(root: string, action: string, args: Record<string, unknown> = {}) =>
  call<T>('api_load_catalog', { root, query: { action, ...args } });
export const requestPaths = (items: TreeItem[]): string[] =>
  items.flatMap((i) =>
    i.error
      ? []
      : i.kind === 'folder'
        ? requestPaths(i.children)
        : i.method === 'TCP'
          ? []
          : [i.path],
  );
export function stages(type: Template, target = 10): Stage[] {
  const hold = (seconds: number, goal: number, ramp = false) => ({
    seconds,
    target: Math.max(1, Math.round(goal)),
    ramp,
  });
  switch (type) {
    case 'smoke':
      return [hold(60, 1)];
    case 'load':
      return [hold(120, target, true), hold(600, target), hold(60, 1, true)];
    case 'stress':
      return [0.5, 1, 1.5, 2].map((v) => hold(300, target * v));
    case 'spike':
      return [
        hold(60, target),
        hold(10, target * 10, true),
        hold(60, target * 10),
        hold(60, target),
      ];
    case 'soak':
      return [hold(7200, target * 0.6)];
    case 'limit':
      return [1, 2, 3, 4, 5].map((v) => hold(30, v * target));
  }
}
export const initial = (): Spec => ({
  format: 1,
  template: 'smoke',
  mock: '',
  model: 'closed',
  maxUsers: 10,
  warmupSeconds: 0,
  stages: stages('smoke'),
  scenarios: [{ name: '1', weight: 1, requests: [] }],
});
export const pct = (m: Metric) => (m.count ? (100 * m.errors) / m.count : 0);
export const pointMetric = (p: Point, path: string) =>
  path ? p.byRequestInterval?.[path] : p.interval;
export const rate = (count: number, seconds: number) => count / Math.max(0.001, seconds);
export function averageRps(count: number, elapsed: number, warmupSeconds = 0) {
  const measuredSeconds = elapsed - warmupSeconds;
  return measuredSeconds > 0 ? count / measuredSeconds : null;
}
export const number = (v: number | undefined | null) =>
  v == null ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: 2 });
export const savedEvent = 'dachsterm.api.loads';
