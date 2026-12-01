import { tr } from '../../lib/i18n';
import type { IconName } from '../../components/Icon';
import type { Profile } from '../../lib/ipc';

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
    get title() {
      return tr('tools.catalog.openPort');
    },
  },
  {
    id: 'portUse',
    get title() {
      return tr('tools.catalog.portInUse');
    },
  },
  {
    id: 'service',
    get title() {
      return tr('tools.catalog.serviceConnection');
    },
  },
] as const;

export type ToolActionId = (typeof toolActions)[number]['id'];
export type ToolId = (typeof networkTools)[number]['id'];

/** A target sent to the service check. No profile means the check runs from this PC. */
export type ServiceHandoff = { target: string; profile: Profile | null };
