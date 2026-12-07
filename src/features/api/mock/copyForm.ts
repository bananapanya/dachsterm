import { tr } from '../../../lib/i18n';
import { call } from '../../../lib/ipc';
import { mockChanged, type MockSnapshot } from './model';
import type { CollectionForm } from '../collections/CollectionDialog';
import type { OpenApiRequest } from '../collections/model';

export function mockCopyForm(
  root: string,
  originalName: string,
  open: OpenApiRequest,
): CollectionForm {
  return {
    kind: 'name',
    title: 'api.saveAs',
    action: 'common.save',
    initial: tr('api.copyName', { name: originalName }),
    submit: async (name) => {
      const { document } = await call<MockSnapshot>('api_mock_read', { root, name: originalName });
      await call('api_mock_save', { root, name, document });
      window.dispatchEvent(new Event(mockChanged));
      open({ root, path: name, name, method: 'Mock', documentKind: 'mock' });
    },
  };
}
