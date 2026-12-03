import { describe, expect, it } from 'vitest';
import { folderChoices, parseRecent, withRecent } from './recentFolders';

describe('recent folders', () => {
  it('keeps only well-formed saved values', () => {
    expect(parseRecent(null)).toEqual({});
    expect(parseRecent('not json')).toEqual({});
    expect(parseRecent('[]')).toEqual({});
    expect(parseRecent(JSON.stringify({ a: ['/x', 3, '', '/y'], b: 'oops', c: [] }))).toEqual({
      a: ['/x', '/y'],
    });
  });

  it('puts the latest folder first without repeating it, ten at most', () => {
    let store = {};
    for (let i = 0; i < 12; i++) store = withRecent(store, 'p', `/f${i}`);
    store = withRecent(store, 'p', '/f5');
    expect(store).toEqual({
      p: ['/f5', '/f11', '/f10', '/f9', '/f8', '/f7', '/f6', '/f4', '/f3', '/f2'],
    });
  });

  it('drops the place used longest ago past fifty places', () => {
    let store = {};
    for (let i = 0; i < 51; i++) store = withRecent(store, `p${i}`, '/');
    store = withRecent(store, 'p1', '/again');
    expect(Object.keys(store)).toHaveLength(50);
    expect(store).not.toHaveProperty('p0');
    expect(Object.keys(store).at(-1)).toBe('p1');
  });
});

describe('what an empty address bar offers', () => {
  it("puts the workspace's named folders before the recent ones, each path once", () => {
    const named = [
      { name: '로그', path: '/var/log' },
      { name: '앱', path: '/srv/app' },
      { name: '지금', path: '/home/me' },
    ];
    expect(folderChoices(named, ['/srv/app', '/tmp', '/home/me', '/etc'], '/home/me')).toEqual([
      { label: '로그 · /var/log', text: '/var/log' },
      { label: '앱 · /srv/app', text: '/srv/app' },
      { label: '/tmp', text: '/tmp' },
      { label: '/etc', text: '/etc' },
    ]);
    expect(folderChoices([], ['/tmp'], '/')).toEqual([{ label: '/tmp', text: '/tmp' }]);
  });
});
