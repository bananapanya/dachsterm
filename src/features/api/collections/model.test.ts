import { describe, expect, it } from 'vitest';
import { dropAction, rowKey, visibleRows, type OpenCollection, type TreeItem } from './model';

const request = (path: string, name: string): TreeItem => ({
  kind: 'request',
  path,
  name,
  seq: 1,
  method: 'GET',
  error: null,
  children: [],
});
const orders = '주문'.normalize('NFD');
const folder: TreeItem = {
  kind: 'folder',
  path: 'orders',
  name: orders,
  seq: 1,
  method: null,
  error: null,
  children: [request('orders/list.req.json', orders + ' 목록')],
};
const collections: OpenCollection[] = [
  {
    root: 'A',
    tree: { id: 'a', name: 'Service', items: [folder, request('login.req.json', 'Login')] },
    error: null,
  },
  {
    root: 'B',
    tree: { id: 'b', name: 'Test', items: [request('info.req.json', 'Info')] },
    error: null,
  },
];
const expanded = new Map([[rowKey('A', 'orders'), true]]);

describe('API collection tree', () => {
  it('expands roots independently and leaves stored expansion intact during a search', () => {
    const closed = new Map([[rowKey('A', ''), false]]);
    const labels = (query: string) => visibleRows(collections, closed, query).map((r) => r.name);
    expect(labels('')).toEqual(['Service', 'Test', 'Info']);
    expect(labels('주문')).toEqual(['Service', orders, orders + ' 목록']);
    expect(labels('missing')).toEqual([]);
    expect(labels('')).toEqual(['Service', 'Test', 'Info']);
  });
  it('keeps a registered folder with a damaged manifest accessible', () => {
    const [root] = visibleRows(
      [{ root: 'C:\\Data\\Demo', tree: null, error: 'invalid' }],
      new Map(),
      '',
    );
    expect(root).toMatchObject({ name: 'Demo', kind: 'collection', error: 'invalid' });
  });
  it('places a row on either side of an expanded folder, across levels and between collections', () => {
    const rows = visibleRows(collections, expanded, '');
    const [root, parent, child, sibling, target] = rows;
    expect(dropAction(child, { row: parent, side: 'after' }, rows)).toEqual({
      kind: 'move',
      path: child.path,
      parent: '',
      before: sibling.path,
    });
    expect(dropAction(sibling, { row: parent, side: 'inside' }, rows)).toMatchObject({
      parent: 'orders',
    });
    expect(dropAction(sibling, { row: child, side: 'before' }, rows)).toMatchObject({
      parent: 'orders',
      before: child.path,
    });
    expect(dropAction(parent, { row: target, side: 'inside' }, rows)).toMatchObject({
      parent: '',
      path: 'orders',
    });
    expect(dropAction(parent, { row: child, side: 'before' }, rows)).toBeNull();
    expect(dropAction(root, { row: target, side: 'inside' }, rows)).toBeNull();
  });
});
