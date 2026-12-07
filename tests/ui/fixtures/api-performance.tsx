import { ApiEditorProvider } from '../../../src/app/ApiEditorProvider';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { mockIPC } from '@tauri-apps/api/mocks';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import { RouteEditor } from '../../../src/features/api/mock/RouteEditor';
import { newRoute } from '../../../src/features/api/mock/model';
import { Dashboard } from '../../../src/features/api/load/Dashboard';
import LoadPane from '../../../src/features/api/load/LoadPane';
import {
  initial,
  type Event,
  type Metric,
  type Summary,
} from '../../../src/features/api/load/model';
import '../../../src/app/styles.css';
import '../../../src/features/api/load/load.css';

const sample: Metric = {
  count: 8,
  errors: 1,
  bytes: 48,
  sentBytes: 8,
  mean: 8,
  p50: 7,
  p75: 8,
  p90: 9,
  p95: 10,
  p99: 14,
  p999: 14,
  max: 14,
  rawP95: 8,
  raw: { p50: 6, p75: 7, p90: 8, p95: 8, p99: 12, p999: 12, max: 12, mean: 7 },
  statuses: { '200': 7, '503': 1 },
  histogram: [
    [8, 6],
    [16, 2],
  ],
  errorTypes: { status: 1 },
};
const events: Event[] = [1, 2, 3].map((i) => ({
  id: 'run',
  elapsed: i,
  phase: 'running',
  interval: sample,
  total: sample,
  requests: { 'orders.req.json': sample },
  byRequestInterval: { 'orders.req.json': sample },
  active: 3,
  target: 8,
  missed: 0,
}));
const options = new URLSearchParams(location.search);
if (options.has('history')) {
  let baseline: string | null = null;
  const resultReads: string[] = [];
  Reflect.set(window, 'loadResultReads', resultReads);
  const doc = {
    ...initial(),
    mock: 'Mock 1',
    scenarios: [{ name: 'Orders', weight: 1, requests: ['orders.req.json'] }],
  };
  const items: Summary[] = Array.from({ length: options.has('empty') ? 0 : 4 }, (_, i) => ({
    id: 'run-' + i,
    name: 'Orders',
    started: Date.UTC(2026, 0, 2, 12 - i),
    version: '1',
    scope: 'inProcessMock',
    spec: { ...doc, mock: 'Mock ' + (i + 1) },
    final: {
      ...events[2],
      id: 'run-' + i,
      phase: 'finished',
      total: { ...sample, count: 120 - 10 * i, p95: 10 + 5 * i },
    },
  }));
  mockIPC((command, args) => {
    if (command === 'api_tree')
      return { items: [{ kind: 'request', method: 'GET', path: 'orders.req.json' }] };
    if (command === 'api_mock_list')
      return [1, 2, 3, 4].map((i) => ({ name: 'Mock ' + i, live: { measurable: true } }));
    if (command === 'api_variable_state')
      return { environments: [], globals: [], collection: [], folder: [] };
    if (command === 'api_load_export') {
      Reflect.set(window, 'loadExport', args);
      return;
    }
    if (command === 'api_load_start') {
      const { onEvent } = args as { onEvent: { onmessage: (event: Event) => void } };
      const run = { ...events[0], id: 'run-current', total: { ...sample, count: 5 } };
      onEvent.onmessage(run);
      window.addEventListener(
        'fixture-finish-load',
        () => {
          const final = {
            ...run,
            phase: 'finished' as const,
            elapsed: 4,
            total: { ...sample, count: 25 },
          };
          items.unshift({
            id: run.id,
            name: 'Orders',
            started: Date.UTC(2026, 0, 2, 14),
            version: '1',
            scope: 'inProcessMock',
            spec: doc,
            final,
          });
          onEvent.onmessage(final);
        },
        { once: true },
      );
      return run.id;
    }
    if (command === 'api_load_control') return;
    if (command !== 'api_load_catalog') throw new Error(command);
    const { query } = args as { query: { action: string; id: string | null } };
    if (query.action === 'read') return { document: doc, revision: '1' };
    if (query.action === 'history') return { items, baseline };
    if (query.action === 'baseline') {
      baseline = query.id;
      return;
    }
    if (query.action === 'result' && query.id) {
      resultReads.push(query.id);
      return {
        summary: items.find((i) => i.id === query.id),
        events: options.has('noTimeline') ? [] : events,
      };
    }
    throw new Error(command);
  });
}
function MetricFixture() {
  const [routes, setRoutes] = useState([newRoute()]),
    [invalid, setInvalid] = useState(false);
  if (options.has('history'))
    return (
      <LoadPane
        root="fixture"
        name="Orders"
        active
        profiles={[]}
        live={() => false}
        dirty={() => {}}
      />
    );
  if (options.has('dashboard')) {
    const observed = events.map((point, i) => {
      function metric(ok: number, failed: number, timeouts: number): Metric {
        const statuses: Record<string, number> = {};
        if (ok) statuses['200'] = ok;
        if (failed) statuses['503'] = failed;
        const count = ok + failed + timeouts;
        return {
          ...sample,
          count,
          errors: failed + timeouts,
          statuses,
          sentBytes: 32 * count,
          bytes: 256 * ok + 64 * failed,
          histogram: [
            [8, ok],
            [16, failed + timeouts],
          ],
          errorTypes: { status: failed, timeout: timeouts },
        };
      }
      const completed = ((i + 1) * (10 + i)) / 2;
      const rejected = ((i + 1) * (i + 2)) / 2;
      return {
        ...point,
        interval: metric(5 + i, i + 1, 1),
        total: metric(completed, rejected, i + 1),
        generator: { cpu: 7 + 2 * i, memory: 100 * 1048576, sockets: 3 },
        requests: {
          'orders.req.json': metric(completed, 0, 0),
          'stock.req.json': metric(0, rejected, 0),
          'timeout.req.json': metric(0, 0, i + 1),
        },
        byRequestInterval: {
          'orders.req.json': metric(5 + i, 0, 0),
          'stock.req.json': metric(0, i + 1, 0),
          'timeout.req.json': metric(0, 0, 1),
        },
        observers: [
          {
            profileId: 'observed',
            name: 'Sample API',
            namespace: 'staging',
            pods: [
              {
                name: 'orders-integration-service-reconciliation-worker-replica-8fbbcdb45-92swq',
                cpuMillis: 16,
                memoryBytes: 0,
                restarts: 0,
              },
            ],
          },
        ],
      };
    });
    return (
      <section className="api-load-pane">
        <Dashboard points={observed} last={observed[2]} />
      </section>
    );
  }
  return (
    <>
      <RouteEditor routes={routes} change={setRoutes} invalid={setInvalid} disabled={false} />
      <output data-testid="routes">{invalid ? 'invalid' : JSON.stringify(routes)}</output>
      <Dashboard points={events} last={events[2]} />
    </>
  );
}
applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(
  <ApiEditorProvider>
    <MetricFixture />
  </ApiEditorProvider>,
);
