import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { Channel } from '@tauri-apps/api/core';
import type { SessionEvent } from '../../../src/features/terminal/sessionTypes';

const protocol = new URLSearchParams(location.search).get('protocol');
if (protocol !== 'ssh' && protocol !== 'serial' && protocol !== 'telnet')
  throw new Error('protocol');
Object.defineProperty(window, 'isTauri', { value: true });
mockWindows('terminal-demo');
mockIPC(
  (command, args) => {
    if (command === 'detached_info')
      return {
        id: 'demo',
        profile: { ...blankProfile(), id: 'p', name: protocol, protocol },
        cols: 80,
        rows: 24,
      };
    if (command === 'attach_terminal') {
      const { onEvent } = args as { onEvent: Channel<SessionEvent> };
      onEvent.onmessage({ type: 'replay', active: true });
      onEvent.onmessage({ type: 'state', status: 'connected', message: '연결됨' });
      onEvent.onmessage({ type: 'replay', active: false });
      return null;
    }
    if (command === 'broadcast_status') return { selected: [], targets: [] };
    if (command === 'sftp_list') {
      document.body.dataset.listed = 'true';
      return { path: '/home', entries: [] };
    }
    if (command.endsWith('_list')) return [];
    if (command.startsWith('plugin:') || command === 'ui_set_locale') return null;
    throw new Error(command);
  },
  { shouldMockEvents: true },
);

const { blankProfile } = await import('../../../src/lib/ipc');
await import('../../../src/main');
