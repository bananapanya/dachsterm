import { describe, expect, it } from 'vitest';
import { ENDED_MS, endedName, pickEnded } from './ended';
import type { EndedView } from './types';

const now = 1_796_301_296_789;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ended = (n: number, machine: string, ago: number): EndedView => ({
  key: `${machine}/${id(n)}`,
  machine,
  program: 'claude',
  sessionId: id(n),
  cwd: `/work/p${n}`,
  gitBranch: null,
  firstPrompt: null,
  modified: now - ago,
  folderExists: true,
});

describe('pickEnded', () => {
  it('keeps the newest twenty per machine, newest first', () => {
    const list = [
      ...Array.from({ length: 25 }, (_, n) => ended(n, 'local', n * 1000)),
      ...Array.from({ length: 3 }, (_, n) => ended(100 + n, 'wsl:U', n * 1000 + 500)),
    ].reverse();
    const picked = pickEnded(list, [], now);
    expect(picked.filter((e) => e.machine === 'local')).toHaveLength(20);
    expect(picked.filter((e) => e.machine === 'wsl:U')).toHaveLength(3);
    expect(picked[0].sessionId).toBe(id(0));
    expect(picked.map((e) => e.modified)).toEqual(
      [...picked.map((e) => e.modified)].sort((a, b) => b - a),
    );
  });

  it('leaves out sessions older than a week and ones running now', () => {
    const list = [ended(1, 'local', 1000), ended(2, 'local', ENDED_MS + 1), ended(3, 'ssh:c', 5)];
    const picked = pickEnded(list, [{ sessionId: id(3) }], now);
    expect(picked.map((e) => e.sessionId)).toEqual([id(1)]);
  });

  it('names a row by its folder', () => {
    expect(endedName({ cwd: 'E:\\Work\\dachsterm\\', sessionId: id(1) })).toBe('dachsterm');
    expect(endedName({ cwd: '/srv/app', sessionId: id(1) })).toBe('app');
    expect(endedName({ cwd: '/', sessionId: id(1) })).toBe('00000000');
  });
});
