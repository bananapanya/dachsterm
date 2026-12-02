import { describe, expect, it, vi } from 'vitest';
import type { CurrentWorkspace } from '../lib/workspaceFolders';
import { folderItems, folderPlaceOf, isNamed, tabAt } from './workspaceFolderItems';

type Tab = Parameters<typeof folderPlaceOf>[0] & { tabId: string };
const tab = (
  tabId: string,
  kind: Tab['kind'],
  id: string,
  localTarget?: Tab['localTarget'],
): Tab => ({ tabId, kind, profile: { id }, localTarget });
const shell = { id: 'pwsh', name: 'PowerShell', kind: 'shell', follow: 'typed' } as const;
const ssh1 = tab('a', 'ssh', 'p1');
const ssh2 = tab('b', 'ssh', 'p1');
const local = tab('c', 'local', 'local:pwsh', shell);
const ftp = tab('d', 'ftp', 'p1');

describe('where a named folder belongs', () => {
  it('is a saved SSH session or a shell of this PC', () => {
    expect(folderPlaceOf(ssh1)).toEqual({ kind: 'saved', profileId: 'p1' });
    expect(folderPlaceOf(local)).toEqual({ kind: 'local', targetId: 'pwsh' });
    for (const kind of ['ftp', 'pod', 'telnet', 'serial'] as const)
      expect(folderPlaceOf(tab('x', kind, 'p1'))).toBeNull();
    const folders = [
      { name: 'app', place: { kind: 'saved', profileId: 'p1' }, path: '/srv' },
    ] as const;
    expect(isNamed(folders, { kind: 'saved', profileId: 'p1' }, '/srv')).toBe(true);
    expect(isNamed(folders, { kind: 'saved', profileId: 'p1' }, '/srv/app')).toBe(false);
    expect(isNamed(folders, { kind: 'local', targetId: 'p1' }, '/srv')).toBe(false);
  });

  it('opens in the focused tab when it is at that place, else the first one there', () => {
    const place = { kind: 'saved', profileId: 'p1' } as const;
    expect(tabAt(place, [ftp, ssh1, ssh2, local], ssh2)).toBe(ssh2);
    expect(tabAt(place, [ftp, ssh1, ssh2, local], local)).toBe(ssh1);
    expect(tabAt(place, [ftp, local], undefined)).toBeUndefined();
    expect(tabAt({ kind: 'local', targetId: 'pwsh' }, [ssh1, local], ssh1)).toBe(local);
  });
});

describe('palette items for named folders', () => {
  const current: CurrentWorkspace = {
    id: 'w1',
    name: '운영',
    folders: [
      { name: '로그', place: { kind: 'saved', profileId: 'p1' }, path: '/var/log' },
      { name: '작업', place: { kind: 'local', targetId: 'pwsh' }, path: 'C:\\work' },
    ],
  };

  it('lists the open workspace’s folders, and goes to the tab of their place', () => {
    const go = vi.fn();
    const items = folderItems(current, {
      tabAt: (place) => (place.kind === 'saved' ? ssh1 : undefined),
      placeName: (place) => (place.kind === 'saved' ? 'prod-web' : 'PowerShell'),
      go,
    });
    expect(items.map((i) => [i.title, i.group, i.heading, i.detail, i.blocked])).toEqual([
      ['로그', 'workspaceFolder', '작업 공간 폴더 · 운영', 'prod-web · /var/log', null],
      [
        '작업',
        'workspaceFolder',
        '작업 공간 폴더 · 운영',
        'PowerShell · C:\\work',
        '이 위치에 열린 탭이 없습니다. 탭을 연 뒤 다시 실행하세요.',
      ],
    ]);
    expect(new Set(items.map((i) => i.id)).size).toBe(2);
    items[0].run();
    expect(go).toHaveBeenCalledWith(ssh1, current.folders[0]);
    items[1].run();
    expect(go).toHaveBeenCalledOnce();
  });

  it('has none without an open workspace', () => {
    expect(folderItems(null, { tabAt: () => ssh1, placeName: () => '', go: vi.fn() })).toEqual([]);
  });
});
