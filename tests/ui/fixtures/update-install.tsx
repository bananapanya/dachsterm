import { mockIPC } from '@tauri-apps/api/mocks';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { UpdateStatus } from '../../../src/features/updates/updateState';
import '../../../src/app/styles.css';

declare global {
  interface Window {
    updateFixture: { calls: string[]; dirty: (value: boolean) => void; finish?: () => void };
  }
}
const version = '0.6.0';
const status: UpdateStatus = {
  current: '0.5.0',
  auto: true,
  unavailable: null,
  phase: { state: 'available', version, date: null, notes: null },
};
const calls: string[] = [];
Object.defineProperty(window, 'isTauri', { value: true });
mockIPC(async (command, args) => {
  if (command === 'update_status') return structuredClone(status);
  if (command === 'update_download' || command === 'update_install') {
    if ((args as { version: string }).version !== version) throw new Error('wrong version');
    calls.push(command);
    if (command === 'update_download') {
      status.phase = { state: 'downloading', version, received: 1, total: 2 };
      await new Promise<void>((resolve) => {
        window.updateFixture.finish = resolve;
      });
      status.phase = { state: 'ready', version };
    } else {
      status.phase = { state: 'installing', version };
      if (location.search.includes('fail')) throw '설치 실패';
    }
    return null;
  }
  throw new Error(command);
});
localStorage.setItem('dachsterm.settings.section', 'update');
const { SettingsDialog } = await import('../../../src/app/SettingsDialog');

function App() {
  const [open, setOpen] = useState(true);
  const [dirty, setDirty] = useState(location.search.includes('dirty'));
  window.updateFixture = { ...window.updateFixture, calls, dirty: setDirty };
  return (
    <>
      <button onClick={() => setOpen(true)}>열기</button>
      <SettingsDialog
        open={open}
        setOpen={setOpen}
        restartBlocked={() => dirty}
        snapshot={{ profiles: [], groups: [] }}
        session={undefined}
        changed={() => {}}
      />
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
