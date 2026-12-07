import { tr } from '../../lib/i18n';
import type { IconName } from '../../components/Icon';

/** Tools the menu runs directly. What each one does stays with the title bar that holds its state. */
export const toolActions = [
  {
    id: 'tunnels',
    get title() {
      return tr('tools.catalog.tunnels');
    },
    icon: 'tunnel',
  },
  {
    id: 'sshKey',
    get title() {
      return tr('tools.catalog.generateSshKey');
    },
    icon: 'key',
  },
  {
    id: 'editor',
    get title() {
      return tr('tools.catalog.documentEditor');
    },
    icon: 'file',
  },
] as const satisfies readonly { id: string; title: string; icon: IconName }[];

/** Tools with long results that are read side by side, so each opens as a workspace tab. */
export const networkTools = [
  {
    id: 'portOpen',
    icon: 'search',
    get title() {
      return tr('tools.catalog.openPort');
    },
  },
  {
    id: 'portUse',
    icon: 'grid',
    get title() {
      return tr('tools.catalog.portInUse');
    },
  },
  {
    id: 'service',
    icon: 'cloud',
    get title() {
      return tr('tools.catalog.serviceConnection');
    },
  },
] as const satisfies readonly { id: string; title: string; icon: IconName }[];

/** Watching the Claude Code and Codex sessions on this PC, WSL and the open servers (AM). */
export const monitorTools = [
  {
    id: 'agentMonitor',
    icon: 'activity',
    get title() {
      return tr('agentMonitor.title');
    },
  },
] as const satisfies readonly { id: string; title: string; icon: IconName }[];

export type ToolActionId = (typeof toolActions)[number]['id'];
export type NetworkToolId = (typeof networkTools)[number]['id'];
/** A tool the menu opens as a workspace tab. */
export type TabToolId = NetworkToolId | (typeof monitorTools)[number]['id'];
/** A tool's workspace tab: one the menu opens, or finding files (`search`, FX.4). */
export type ToolId = TabToolId | 'search';
