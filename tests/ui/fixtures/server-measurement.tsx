import { createRoot } from 'react-dom/client';
import { mockIPC } from '@tauri-apps/api/mocks';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';

const fixture = new URLSearchParams(location.search);
const cancelled = new Set<string>();
Object.defineProperty(window, 'isTauri', { value: true });
mockIPC(async (command, args) => {
  if (command === 'api_collection_list' || command === 'api_history') return [];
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
  Reflect.set(window, 'measurementIntervalMs', options.intervalMs);
  // Deterministic UI samples only. Native tests measure actual HTTP exchanges.
  const delays = [22, 34, 86, 39, 28, 122];
  const baseline =
    options.compare && options.concurrency > 1 && options.count >= 3
      ? Math.floor(options.count / 2)
      : 0;
  for (let i = 0; i < Math.min(options.count, delays.length); i++) {
    if (i === 2 && fixture.has('deadline')) return 'deadline';
    await new Promise((resolve) => setTimeout(resolve, fixture.has('slow') ? 600 : 70));
    if (cancelled.has(id)) return;
    const failed = i === 2;
    onEvent.onmessage({
      index: i + 1,
      group: baseline ? (i < baseline ? 'baseline' : 'concurrent') : 'fixed',
      groupElapsedMs: 70 * (i + 1 - (i >= baseline ? baseline : 0)),
      status: failed ? 500 : 200,
      peakInFlight: i < baseline ? 1 : Math.min(options.concurrency, i + 1),
      elapsedMs: delays[i],
      error: null,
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
