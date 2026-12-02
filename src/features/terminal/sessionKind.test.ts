import { describe, expect, it } from 'vitest';
import { capabilities, localTargetOf, sessionSource, type SessionKind } from './sessionKind';
import type { LocalTarget } from './sessionTypes';

const shell: LocalTarget = { id: 'pwsh', name: 'PowerShell', kind: 'shell', follow: 'launch' };
const kinds: SessionKind[] = ['ssh', 'local', 'pod', 'ftp', 'telnet', 'serial'];

describe('session kinds', () => {
  it('gives a local target by kind, never because one happens to be set', () => {
    expect(kinds.map((kind) => localTargetOf({ kind, localTarget: shell }))).toEqual([
      undefined,
      shell,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(localTargetOf({ kind: 'local' })).toBeUndefined();
  });

  it('gives an FTP tab no terminal but its own files', () => {
    const ftp = { kind: 'ftp' as const, connectionId: 'c1' };
    expect(capabilities(ftp).terminal).toBe(false);
    expect(sessionSource(ftp)).toEqual({ kind: 'ftp', connectionId: 'c1' });
  });
});
