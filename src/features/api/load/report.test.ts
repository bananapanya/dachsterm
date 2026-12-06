import { describe, expect, it } from 'vitest';
import { buildSteps, knee } from './Capacity';
import { percentileBound } from './Distribution';
import { initial, type Event, type Metric, type RecordData } from './model';
import { delta, exportReport } from './report';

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
