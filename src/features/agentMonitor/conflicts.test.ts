import { describe, expect, it } from 'vitest';
import { conflictLines } from './conflicts';
import type { Conflict } from './types';

const conflicts: Conflict[] = [
  { kind: 'sameFile', path: 'src/app.ts', sessions: ['pc/a', 'pc/b', 'pc/c'] },
  { kind: 'sameFolder', cwd: 'E:\\Work\\x', sessions: ['pc/a', 'pc/gone'] },
  { kind: 'sameFile', path: 'other.ts', sessions: ['pc/b', 'pc/c'] },
];
const numbers = new Map([
  ['pc/a', 1],
  ['pc/b', 2],
  ['pc/c', 3],
]);

describe('conflict lines', () => {
  it('name the other sessions by number and skip conflicts the session is not in', () => {
    const lines = conflictLines(conflicts, 'pc/a', numbers);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('src/app.ts');
    expect(lines[0]).toContain('#2 #3');
    expect(lines[0]).not.toContain('#1');
  });

  it('drop a conflict whose other sessions have left the screen', () => {
    expect(conflictLines(conflicts, 'pc/a', numbers).join()).not.toContain('E:\\Work\\x');
    expect(conflictLines(conflicts, 'pc/c', numbers)).toHaveLength(2);
  });
});
