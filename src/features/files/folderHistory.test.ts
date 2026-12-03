import { describe, expect, it } from 'vitest';
import {
  historyLimit,
  noHistory,
  rowTowards,
  stepped,
  visited,
  type FolderHistory,
} from './folderHistory';

const walk = (...folders: string[]) => folders.reduce(visited, noHistory);

describe('folder history', () => {
  it('records each folder once it is shown', () => {
    expect(walk('/a', '/a/b')).toEqual({ entries: ['/a', '/a/b'], index: 1 });
    // A refresh lists the same folder again.
    expect(walk('/a', '/a')).toEqual({ entries: ['/a'], index: 0 });
    // Coming back by another way is a new visit.
    expect(walk('/a', '/b', '/a').entries).toEqual(['/a', '/b', '/a']);
  });

  it('steps back and forward, and stops at both ends', () => {
    const history = walk('/a', '/b', '/c');
    const back = stepped(history, -1)!;
    expect(back.folder).toBe('/b');
    expect(stepped(back.history, -1)!.folder).toBe('/a');
    expect(stepped(back.history, 1)!.folder).toBe('/c');
    expect(stepped(history, 1)).toBeNull();
    expect(stepped(walk('/a'), -1)).toBeNull();
    expect(stepped(noHistory, -1)).toBeNull();
    expect(stepped(noHistory, 1)).toBeNull();
  });

  it('keeps its place when the folder a step led to arrives', () => {
    const back = stepped(walk('/a', '/b', '/c'), -1)!;
    expect(visited(back.history, '/b')).toBe(back.history);
    expect(stepped(visited(back.history, '/b'), 1)!.folder).toBe('/c');
  });

  it('drops what was ahead when another folder is opened', () => {
    const back = stepped(walk('/a', '/b', '/c'), -1)!;
    const next = visited(back.history, '/d');
    expect(next).toEqual({ entries: ['/a', '/b', '/d'], index: 2 });
    expect(stepped(next, 1)).toBeNull();
  });

  it('forgets the oldest folders past the limit', () => {
    let history: FolderHistory = noHistory;
    for (let i = 0; i < historyLimit + 5; i++) history = visited(history, `/f${i}`);
    expect(history.entries).toHaveLength(historyLimit);
    expect(history.entries[0]).toBe('/f5');
    expect(history.index).toBe(historyLimit - 1);
    expect(stepped(history, -1)!.folder).toBe(`/f${historyLimit + 3}`);
  });
});

describe('rowTowards', () => {
  it('names the row that leads to the folder just left', () => {
    expect(rowTowards('/home/u', '/home/u/project')).toBe('project');
    expect(rowTowards('/home/u', '/home/u/project/src/deep')).toBe('project');
    expect(rowTowards('/', '/home')).toBe('home');
    expect(rowTowards('C:\\Users\\u', 'C:\\Users\\u\\my dir')).toBe('my dir');
    expect(rowTowards('C:\\', 'C:\\Users')).toBe('Users');
    expect(rowTowards('C:\\Users', 'C:\\Users/u/docs')).toBe('u');
  });

  it('is nothing for a folder that is not inside', () => {
    expect(rowTowards('/home/u', '/home/u')).toBeNull();
    expect(rowTowards('/home/u', '/home/user2/x')).toBeNull();
    expect(rowTowards('/home/u/project', '/home/u')).toBeNull();
    expect(rowTowards('/var', '/home/u')).toBeNull();
  });
});
