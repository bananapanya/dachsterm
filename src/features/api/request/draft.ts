import { tr } from '../../../lib/i18n';
import type { RequestData } from './model';

export const blankRequest = (): RequestData => ({
  name: tr('api.newDraft'),
  method: 'GET',
  url: '',
});

export function isBlankDraft(doc: RequestData) {
  return (
    doc.method === 'GET' &&
    !doc.url &&
    Object.keys(doc).every((key) => key === 'method' || key === 'url' || key === 'name')
  );
}
