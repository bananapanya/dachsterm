import { languages, tr } from '../../../lib/i18n';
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

/** Keeps user-picked names and leaves URL credentials, query values and fragments out of tab titles. */
export function requestDisplayName(doc: Pick<RequestData, 'name' | 'method' | 'url'>) {
  const named = doc.name.trim();
  if (
    named &&
    !Object.values(languages).some(
      ({ t }) =>
        named === t('api.newDraft') ||
        named === t('api.historyRequestName', { method: doc.method }),
    )
  )
    return named;
  const address = doc.url.trim().split(/[?#]/, 1)[0];
  if (address.startsWith('/') && !address.startsWith('//')) return address;
  if (/^\{\{[^{}]+\}\}(?:\/|$)/.test(address)) return address;
  try {
    const url = new URL(address);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      return url.host + (url.pathname === '/' ? '' : url.pathname);
    }
  } catch {
    // An address is often incomplete while the user is entering it.
  }
  return tr('api.newDraft');
}
