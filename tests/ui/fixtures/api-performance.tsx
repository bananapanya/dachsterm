import { ApiEditorProvider } from '../../../src/app/ApiEditorProvider';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import { RouteEditor } from '../../../src/features/api/mock/RouteEditor';
import { newRoute } from '../../../src/features/api/mock/model';
import { Dashboard } from '../../../src/features/api/load/Dashboard';
import type { Event, Metric } from '../../../src/features/api/load/model';
import '../../../src/app/styles.css';
import '../../../src/features/api/load/load.css';

function MetricFixture() {
  const [routes, setRoutes] = useState([newRoute()]),
    [invalid, setInvalid] = useState(false);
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
  if (new URLSearchParams(location.search).has('dashboard')) {
    const observed = events.map((point) => ({
      ...point,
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
    }));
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
