import { describe, expect, it } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import type { Profile } from '../lib/ipc';
import { sshChatPlace, targetOf } from './chatTarget';

const profile = { id: 'web', name: 'web-01' } as Profile;
const terminal = (
  kind: TerminalSession['kind'],
  directory: string | null = '/srv/app',
  localTarget?: TerminalSession['localTarget'],
) =>
  ({
    kind,
    profile,
    localTarget,
    disposed: false,
    connectionId: 'c1',
    snapshot: () => ({ status: 'connected', message: '', directory }),
  }) as unknown as TerminalSession;

describe('where a followed chat opens', () => {
  it('opens on the server and shell folder of the terminal, sharing its connection', () => {
    const target = targetOf(terminal('ssh'), 'claude');
    expect(target).toMatchObject({
      place: { kind: 'ssh', profile },
      folder: '/srv/app',
      program: 'claude',
    });
    if (typeof target === 'string' || target.place.kind !== 'ssh') throw new Error(String(target));
    expect(target.place.via?.()).toBe('c1');
  });

  it('takes a folder given by the caller, and drops one that is not a server path', () => {
    expect(targetOf(terminal('ssh'), 'codex', '/tmp')).toMatchObject({ folder: '/tmp' });
    expect(targetOf(terminal('ssh', 'C:\\Users\\u'), 'claude')).toMatchObject({ folder: '' });
  });

  it('opens on this PC for a local shell, and says why for other tabs or none', () => {
    const local = terminal('local', '/Users/me', {
      id: 'zsh',
      name: 'zsh',
      kind: 'shell',
      follow: 'none',
    } as TerminalSession['localTarget']);
    expect(targetOf(local, 'claude')).toMatchObject({
      place: { kind: 'local', name: 'zsh' },
      folder: '/Users/me',
    });
    expect(targetOf(terminal('pod'), 'claude')).toMatch(/SSH나 로컬 셸/);
    expect(targetOf(undefined, 'claude')).toMatch(/따라갈 터미널 탭이 없습니다/);
  });
});

describe('a new chat opened on a saved session', () => {
  it("shares a connected terminal's connection to the same server, and logs in alone without", () => {
    const saved = { ...profile, host: 'h', port: 22, username: 'u' } as Profile;
    const tab = (status: string, on: Profile = saved) =>
      ({
        kind: 'ssh',
        profile: on,
        disposed: false,
        connectionId: 'c7',
        snapshot: () => ({ status, message: '', directory: null }),
      }) as unknown as TerminalSession;
    const place = sshChatPlace([tab('connected')], saved);
    if (place.kind !== 'ssh') throw new Error(place.kind);
    expect(place.via?.()).toBe('c7');
    for (const sessions of [
      [],
      [tab('disconnected')],
      [tab('connected', { ...saved, host: 'old' })],
    ]) {
      const alone = sshChatPlace(sessions, saved);
      expect(alone.kind === 'ssh' && alone.via).toBeUndefined();
    }
  });
});
