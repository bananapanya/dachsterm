import { describe, expect, it } from 'vitest';
import {
  changeSource,
  fieldSources,
  firstCondition,
  formatField,
  parseField,
  pathVariables,
} from './condition';

describe('condition fields', () => {
  it.each([
    ['query.amount', 'query', 'amount'],
    ['header.x-user', 'header', 'x-user'],
    ['request.path.id', 'path', 'id'],
    ['body $.order.id', 'json', '$.order.id'],
    ['body //order/id', 'xml', '//order/id'],
    ['body', 'body', ''],
    ['count', 'count', ''],
    ['tenant', 'variable', 'tenant'],
    ['', 'variable', ''],
  ])('reads %s', (field, source, name) => {
    expect(parseField(field)).toEqual({ source, name });
  });
  it('writes every source back to a field it reads as the same source', () => {
    for (const source of fieldSources) {
      const name = source === 'json' ? '$.a' : source === 'xml' ? '//a' : 'a';
      expect(parseField(formatField(source, name)).source, source).toBe(source);
    }
  });
  it('keeps the name between named sources and starts body paths fresh', () => {
    expect(changeSource('query.user', 'header')).toBe('header.user');
    expect(changeSource('query.user', 'json')).toBe('body $.');
    expect(changeSource('body $.user', 'query')).toBe('query.');
    expect(changeSource('query.user', 'body')).toBe('body');
  });
  it('starts a new condition from the first path variable', () => {
    expect(pathVariables('/orders/:id/lines/:line/*')).toEqual(['id', 'line']);
    expect(firstCondition('/orders/:id').field).toBe('path.id');
    expect(firstCondition('/orders').field).toBe('query.');
  });
});
