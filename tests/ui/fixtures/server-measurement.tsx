import { createRoot } from 'react-dom/client';
import { mockIPC } from '@tauri-apps/api/mocks';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import { historyFixture } from './server-measure-history';
import '../../../src/app/styles.css';

const fixture = new URLSearchParams(location.search);
const cancelled = new Set<string>();
const saved = historyFixture(fixture.has('history') ? 4 : 0);
const reads: string[] = [];
Reflect.set(window, 'measurementHistoryReads', reads);
Object.defineProperty(window, 'isTauri', { value: true });
mockIPC(async (command, args) => {
  if (command === 'api_collection_list' || command === 'api_history') return [];
  if (command === 'api_measure_history') return saved.map((r) => r.summary);
  if (command === 'api_measure_history_run') {
    const { id } = args as { id: string };
    reads.push(id);
    const record = saved.find((r) => r.summary.id === id);
    if (!record) throw new Error('missing fixture run');
    return record;
  }
  const { id, onEvent, options } = args as {
    id: string;
    onEvent: { onmessage: (data: unknown) => void };
    options: { count: number; concurrency: number; compare: boolean; intervalMs: number };
  };
  if (command === 'api_send_cancel') {
    cancelled.add(id);
    return;
  }
  if (command !== 'api_server_measure') throw new Error(command);
  if (fixture.has('hold')) {
    await new Promise((resolve) =>
      window.addEventListener('fixture-finish-http', resolve, { once: true }),
    );
  }
  Reflect.set(window, 'measurementIntervalMs', options.intervalMs);
  // Deterministic UI samples only. Native tests measure actual HTTP exchanges.
  const delays = [22, 34, 86, 39, 28, 122];
  const baseline =
    options.compare && options.concurrency > 1 && options.count >= 3
      ? Math.floor(options.count / 2)
      : 0;
  const limit = fixture.has('twenty') ? 20 : delays.length;
  for (let i = 0; i < Math.min(options.count, limit); i++) {
    if (i === 2 && fixture.has('deadline')) return 'deadline';
    await new Promise((resolve) => setTimeout(resolve, fixture.has('slow') ? 600 : 70));
    if (cancelled.has(id)) return;
    const detail = fixture.has('details');
    const index = detail ? [2, 1, 3, 5, 4, 6][i] : i + 1;
    const failed = index === 3;
    const transferFailed = detail && index === 4;
    const binary = detail && index === 5;
    const truncated = detail && index === 6;
    const body = binary
      ? 'AQID'
      : truncated
        ? 'x'.repeat(16 * 1024)
        : JSON.stringify({ request: index });
    onEvent.onmessage({
      index,
      completedMs: (i + 1) * 150,
      group: baseline ? (i < baseline ? 'baseline' : 'concurrent') : 'fixed',
      groupElapsedMs: 70 * (i + 1 - (i >= baseline ? baseline : 0)),
      status: transferFailed ? null : failed ? 500 : 200,
      peakInFlight: i < baseline ? 1 : Math.min(options.concurrency, i + 1),
      elapsedMs: delays[i % delays.length],
      error: transferFailed ? 'Connection closed' : null,
      response: transferFailed
        ? null
        : {
            headers: [
              { name: 'X-Sample', value: String(index) },
              { name: 'Set-Cookie', value: 'fixture-secret' },
            ],
            headersTruncated: truncated,
            contentType: binary
              ? 'application/octet-stream'
              : truncated
                ? 'text/plain'
                : 'application/json',
            encoding: binary ? 'base64' : 'text',
            body,
            bytes: binary ? 3 : truncated ? 20000 : body.length,
            truncated,
          },
    });
  }
  return 'complete';
});
const { measurementSeed } = await import('../../../src/features/api/load/measurementSeed');
const { default: ServerMeasurement } =
  await import('../../../src/features/api/load/ServerMeasurement');
applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(
  <ServerMeasurement
    initial={measurementSeed({ name: 'Orders', method: 'GET', url: 'https://example.test/orders' })}
  />,
);
