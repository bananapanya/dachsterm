import { createRoot } from 'react-dom/client';
import { mockIPC } from '@tauri-apps/api/mocks';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';

const fixture = new URLSearchParams(location.search);
const cancelled = new Set<string>();
Object.defineProperty(window, 'isTauri', { value: true });
mockIPC(async (command, args) => {
  const { id, onEvent, options } = args as {
    id: string;
    onEvent: { onmessage: (data: unknown) => void };
    options: { count: number };
  };
  if (command === 'api_send_cancel') {
    cancelled.add(id);
    return;
  }
  if (command !== 'api_server_measure') throw new Error(command);
  // Deterministic UI samples only. Native tests measure actual HTTP exchanges.
  const delays = [22, 34, 86, 39, 28, 122];
  for (let i = 0; i < Math.min(options.count, delays.length); i++) {
    await new Promise((resolve) => setTimeout(resolve, fixture.has('slow') ? 600 : 70));
    if (cancelled.has(id)) return;
    const failed = i === 2;
    onEvent.onmessage({
      index: i + 1,
      status: failed ? 500 : 200,
      elapsedMs: delays[i],
      error: null,
    });
  }
});
const { default: ServerMeasurement } =
  await import('../../../src/features/api/load/ServerMeasurement');
applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(<ServerMeasurement />);
