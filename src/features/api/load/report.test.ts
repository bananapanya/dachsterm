import { describe, expect, it } from 'vitest';
import { buildSteps, knee } from './Capacity';
import { percentileBound } from './Distribution';
import { averageRps, initial, type Event, type Metric, type RecordData } from './model';
import { delta, exportReport } from './report';
import { statusSeries } from './statusSeries';

const metric: Metric = {
  count: 10,
  errors: 0,
  bytes: 120,
  sentBytes: 20,
  mean: 1,
  p50: 1,
  p75: 1,
  p90: 1,
  p95: 20,
  p99: 20,
  p999: 20,
  max: 20,
  rawP95: 19,
  statuses: { '200': 10 },
  histogram: [
    [1, 9],
    [20, 1],
  ],
  errorTypes: {},
};
const event: Event = {
  id: 'run',
  elapsed: 1,
  phase: 'finished',
  interval: metric,
  total: metric,
  requests: { '=example.req.json': metric },
  byRequestInterval: {},
  target: 10,
  active: 1,
  missed: 0,
};
const record: RecordData = {
  summary: {
    name: '<script>inert</script>',
    id: 'run',
    started: 0,
    version: '1.0',
    scope: 'inProcessMock',
    spec: initial(),
    final: event,
  },
  events: [event],
};

describe('performance results', () => {
  it('uses the full measured duration for throughput even when the last interval is short', () => {
    expect(averageRps(52, 7.5, 1)).toBe(8);
    expect(averageRps(10, 2)).toBe(5);
    expect(averageRps(0, 1)).toBe(0);
    expect(averageRps(0, 1, 2)).toBeNull();
  });

  it('ranks codes over the timeline and preserves each interval total in the grouped series', () => {
    const counts: Record<string, number>[] = [
      { '200': 5, '429': 2, '500': 3, '503': 1 },
      { '200': 2, '201': 8, '429': 2 },
    ];
    const points = counts.map((statuses) => ({ ...event, interval: { ...metric, statuses } }));
    expect(statusSeries(points, '', 'other')).toEqual([
      { label: 'HTTP 201', values: [0, 8] },
      { label: 'HTTP 200', values: [5, 2] },
      { label: 'HTTP 429', values: [2, 2] },
      { label: 'other', values: [4, 0] },
    ]);
  });
  it('filters status counts by request and distinguishes a measured zero from missing history', () => {
    const legacy = { ...event };
    Reflect.deleteProperty(legacy, 'byRequestInterval');
    const selected = {
      ...event,
      byRequestInterval: { order: { ...metric, statuses: { '429': 2 } } },
    };
    expect(statusSeries([legacy, event, selected], 'order', 'other')).toEqual([
      { label: 'HTTP 429', values: [null, 0, 2] },
    ]);
    expect(statusSeries([event], 'order', 'other')).toEqual([]);
  });
  it('exports stand-alone graphs with escaped titles, CSV formula protection and full JSON', () => {
    const html = exportReport(record, 'html');
    expect(html).toContain('<svg');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(exportReport(record, 'csv')).toContain('"\'=example.req.json"');
    expect(JSON.parse(exportReport(record, 'json')).summary.final.total.count).toBe(10);
  });
  it('merges interval bins by population and omits a difference for an empty baseline', () => {
    expect(percentileBound([metric, { ...metric, histogram: [[1, 100]] }], 0.95)).toBe(1);
    expect(percentileBound([], 0.99)).toBeNull();
    expect(delta(5, 0)).toBeNull();
  });
  it('keeps the final target and bounds step count and duration', () => {
    expect(buildSteps(2, 2, 5, 4).map((s) => s.target)).toEqual([2, 4, 5]);
    expect(buildSteps(1, 1, 20000, 300)).toEqual([]);
    expect(
      knee(
        [1, 2, 10].map((p95, i) => ({
          p95,
          elapsed: i,
          target: i + 1,
          passed: true,
          rps: 1,
          errorPercent: 0,
        })),
      )?.target,
    ).toBe(2);
  });
});
