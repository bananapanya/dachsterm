import type { HandoffPort } from '../lib/handoff';
import { tr } from '../lib/i18n';
import type { MenuItem } from './ContextMenu';

export function apiRequestItems(
  handoff: HandoffPort,
  url: string | null,
  profileId: string | null,
  options?: { port?: number; close?: () => void },
): MenuItem[] {
  if (!url || !handoff.can('apiRequest')) return [];
  return [
    {
      label: options?.port
        ? tr('components.apiRequestMenu.port', { port: options.port })
        : tr('components.apiRequestMenu.open'),
      run: () => {
        options?.close?.();
        handoff.send({ kind: 'apiRequest', url, profileId });
      },
    },
  ];
}
