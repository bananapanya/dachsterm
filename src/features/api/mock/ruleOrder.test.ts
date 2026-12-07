import { expect, it } from 'vitest';
import type { Rule } from './model';
import {
  addCase,
  contentTypeOf,
  isUnreachable,
  moveItem,
  otherHeaders,
  statusesOf,
  withHeaders,
} from './ruleOrder';

const always: Rule = { responses: [{ status: 200, body: '' }] };
const when: Rule = {
  conditions: [{ field: 'query.fail', op: 'exists', value: '' }],
  responses: [
    { status: 503, body: '' },
    { status: 200, body: '' },
  ],
};

it('adds a conditional response before the one that takes every request', () => {
  const added = addCase([when, always], '/orders/:id');
  expect(added.index).toBe(1);
  expect(added.rules[1].conditions?.[0].field).toBe('path.id');
  expect(added.rules[2]).toBe(always);
  expect(addCase([when], '/').index).toBe(1);
});
it('marks only what follows a response without conditions as unused', () => {
  expect([0, 1, 2].map((i) => isUnreachable([when, always, when], i))).toEqual([
    false,
    false,
    true,
  ]);
});
it('moves an item and lists each status once', () => {
  expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  expect(statusesOf([when, always])).toEqual([503, 200]);
});
it('keeps the content type apart from the other headers, whatever its case', () => {
  const reply = { status: 200, body: '', headers: { 'Content-Type': 'text/plain', ETag: '1' } };
  expect(contentTypeOf(reply)).toBe('text/plain');
  expect(otherHeaders(reply)).toEqual([['ETag', '1']]);
  expect(withHeaders('text/html', [...otherHeaders(reply), ['', 'unnamed']])).toEqual({
    'content-type': 'text/html',
    ETag: '1',
  });
  expect(withHeaders('', [])).toEqual({});
});
