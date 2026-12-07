import { averageRps, number, pct, type Summary } from './model';

export function signed(value: number | null, unit = '') {
  return value === null ? '—' : (value > 0 ? '+' : '') + number(value) + unit;
}

export const throughput = (s: Summary) =>
  averageRps(s.final.total.count, s.final.elapsed, s.spec.warmupSeconds);

export const latency = (s: Summary, key: 'p95' | 'p99') =>
  s.final.total.count ? s.final.total[key] : null;
export const errorRate = (s: Summary) => (s.final.total.count ? pct(s.final.total) : null);
export const valueWithUnit = (value: number | null, unit: string) =>
  value == null ? '—' : number(value) + unit;
