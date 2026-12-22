// Isolated UI fixture for the agent status hooks' entrances (AW.1): a WSL tab's header menu and the
// terminal settings. The backend is a stand-in that keeps each machine's state in memory.
import { createRoot } from 'react-dom/client';
import type { HookMachine, HookStatus } from '../../../src/features/agentMonitor/agentHooks';
import type { TerminalSession } from '../../../src/features/terminal/session';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __hooks: {
      states: Record<string, HookStatus['state']>;
      calls: { command: string; machine?: string }[];
    };
  }
}

const machines: HookMachine[] = [
  { id: 'local', name: '' },
  { id: 'wsl:Ubuntu', name: 'Ubuntu' },
  { id: 'ssh:c1', name: 'web' },
];
window.__hooks = {
  states: { local: 'installed', 'wsl:Ubuntu': 'notInstalled', 'ssh:c1': 'changed' },
  calls: [],
};
const statusOf = (machine: string): HookStatus => ({
  state: window.__hooks.states[machine],
  settings:
    machine === 'local'
      ? 'C:\\Users\\me\\.claude\\settings.json'
      : '/home/me/.claude/settings.json',
  backup: '/home/me/.claude/settings.json.dachsterm-backup',
  events: ['SessionStart', 'UserPromptSubmit', 'Stop'],
  found: window.__hooks.states[machine] === 'notInstalled' ? 0 : 3,
});
const example = (command: string) =>
  JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } });

Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    invoke: async (command: string, args: { machine?: string }) => {
      window.__hooks.calls.push({ command, machine: args?.machine });
      const machine = args?.machine ?? '';
      if (command === 'agent_hooks_machines') return machines;
      if (command === 'agent_hooks_status') return statusOf(machine);
      if (command === 'agent_hooks_install') {
        window.__hooks.states[machine] = 'installed';
        return statusOf(machine);
      }
      if (command === 'agent_hooks_uninstall') {
        window.__hooks.states[machine] = 'notInstalled';
        return statusOf(machine);
      }
      if (command === 'agent_hooks_launch')
        return {
          file: null,
          sh: example("printf '%s' 'sh-form' #dachsterm-status-hook"),
          powershell: example("[Console]::Out.Write('ps-form') #dachsterm-status-hook"),
        };
      if (command === 'clipboard_write_text') return null;
      throw `unexpected ${command}`;
    },
    transformCallback: () => 0,
  },
});

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const { useTabMenu } = await import('../../../src/app/useTabMenu');
const { tabKey } = await import('../../../src/app/workspaceLayout');
const { AgentHookMachines } = await import('../../../src/features/agentMonitor/AgentHookMachines');
const { TerminalSettingsPanel } = await import('../../../src/features/terminal/TerminalSettings');
applyTheme(getCurrentTheme());

const ref = { kind: 'session' as const, tabId: 't1' };
const key = tabKey(ref);
const workspace = {
  layout: { root: { type: 'group', id: 'g1', tabs: [ref], active: key } },
  focusedGroup: { id: 'g1', tabs: [ref], active: key },
  select: () => {},
} as never;
const wslTab = {
  kind: 'local',
  tabId: 't1',
  connectionId: 'c-wsl',
  localTarget: { id: 'wsl:Ubuntu', name: 'Ubuntu', kind: 'wsl', follow: 'none' },
  profile: { name: 'Ubuntu', workspace: '' },
  snapshot: () => ({ status: 'connected', directory: '/home/me' }),
  terminal: { hasSelection: () => false },
  view: { set: () => {}, snapshot: () => ({}) },
  highlighter: { enabled: false },
} as unknown as TerminalSession;
const none = () => {};

function TabHeader() {
  const menu = useTabMenu({
    workspace,
    narrow: false,
    sessionOf: (k) => (k === key ? wslTab : undefined),
    actions: {
      split: none,
      agent: none,
      detach: none,
      server: none,
      review: none,
      reconnect: none,
      close: none,
      closeGroup: none,
      files: { reloadable: () => false, reload: none, history: () => null },
      chat: {
        owns: () => false,
        again: none,
        find: none,
        copy: none,
        terminal: () => null,
        toTerminal: none,
        window: () => false,
        toWindow: none,
        ask: none,
      },
    },
  });
  return (
    <>
      <div
        role="tab"
        tabIndex={0}
        aria-selected
        onContextMenu={(e) => {
          e.preventDefault();
          menu.open(key, { x: e.clientX, y: e.clientY });
        }}
      >
        Ubuntu
      </div>
      {menu.element}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <div style={{ display: 'grid', gap: 16, maxWidth: 720, padding: 16 }}>
    <TabHeader />
    <div className="dialog-body">
      <TerminalSettingsPanel agentHooks={<AgentHookMachines />} />
    </div>
  </div>,
);
