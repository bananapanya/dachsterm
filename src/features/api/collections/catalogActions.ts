import { tr } from '../../../lib/i18n';
import { call } from '../../../lib/ipc';
import { initial, query, savedEvent, type Snapshot } from '../load/model';
import { mockChanged, type MockSnapshot } from '../mock/model';
import type { SidebarDocument } from '../mock/MockList';
import type { CollectionForm } from './CollectionDialog';
import type { OpenApiRequest } from './model';

export async function createScenario(root: string) {
  const { name } = await query<{ name: string }>(root, 'save', {
    name: tr('api.load.new'),
    document: initial(),
    uniqueName: true,
  });
  window.dispatchEvent(new Event(savedEvent));
  return name;
}

export function catalogCopyForm(
  root: string,
  item: SidebarDocument,
  open: OpenApiRequest,
): CollectionForm {
  return {
    kind: 'name',
    title: 'api.saveAs',
    action: 'common.save',
    initial: tr('api.copyName', { name: item.name }),
    submit: async (name) => {
      if (item.kind === 'mock') {
        const { document } = await call<MockSnapshot>('api_mock_read', { root, name: item.name });
        await call('api_mock_save', { root, name, document });
        window.dispatchEvent(new Event(mockChanged));
      } else {
        const { document } = await query<Snapshot>(root, 'read', { name: item.name });
        await query(root, 'save', { name, document });
        window.dispatchEvent(new Event(savedEvent));
      }
      open({
        root,
        path: name,
        name,
        method: item.kind === 'mock' ? 'Mock' : 'Load',
        documentKind: item.kind,
      });
    },
  };
}
