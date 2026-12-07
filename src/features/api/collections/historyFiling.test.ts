import { expect, it } from 'vitest';
import { filedHistoryDocument } from './historyFiling';
import { type HistoryEntry } from './history';
import type { RequestData } from '../request/model';

it('files a live request with credential references while preserving the current replay and public body', () => {
  const entry: HistoryEntry = {
    root: '',
    path: '',
    id: 4,
    method: 'POST',
    url: 'https://example.test/first?token=***&limit=***',
    status: 200,
    elapsedMs: 2,
    timestamp: 1,
  };
  const document: RequestData = {
    name: '',
    method: 'POST',
    url: 'https://example.test/first?token=fixture-value&limit=5',
    params: [{ name: 'token', value: 'fixture-value' }],
    headers: [
      { name: 'Authorization', value: 'Bearer fixture-value' },
      { name: 'X-Client', value: 'desktop' },
    ],
    body: { type: 'json', text: '{"orders":[{"total":12.50}]}' },
  };
  const shared = filedHistoryDocument(entry, document);
  expect(shared.url).toBe('https://example.test/first?token={{token}}&limit=5');
  expect(shared.params?.[0].value).toBe('{{token}}');
  expect(shared.headers).toEqual([
    { name: 'Authorization', value: 'Bearer {{Authorization}}' },
    { name: 'X-Client', value: 'desktop' },
  ]);
  expect(shared.body?.text).toBe(document.body?.text);
  expect(JSON.stringify(shared)).not.toContain('fixture-value');
  expect(document.url).toContain('token=fixture-value');
});
