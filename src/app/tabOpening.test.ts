// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import { blankProfile } from '../lib/ipc';
import { LOCAL_CLUSTER } from './connectionSections';
import { placeOf, startLocal } from './tabOpening';

const target = { id: 'default-shell', name: 'zsh', kind: 'shell', follow: 'typed' } as const;
const saved = { ...blankProfile(), id: 'p1', name: 'web' };

describe('opening a tab again', () => {
  it("names a local tab's shell and a saved connection as it is saved now", () => {
    const tab = (fields: object) => ({ kind: 'local', ...fields }) as unknown as TerminalSession;
    const local = tab({ localTarget: target, profile: blankProfile() });
    expect(placeOf(local, saved)).toEqual({ kind: 'local', target, cluster: undefined });
    const cluster = tab({ localTarget: target, profile: LOCAL_CLUSTER });
    expect(placeOf(cluster, saved)).toMatchObject({ kind: 'local', cluster: LOCAL_CLUSTER });
    const remote = tab({ kind: 'ssh', profile: { ...saved, name: 'old name' } });
    expect(placeOf(remote, saved)).toEqual({ kind: 'saved', profile: saved });
    // The kind decides, not whether a target happens to be set.
    const odd = tab({ kind: 'ssh', localTarget: target, profile: saved });
    expect(placeOf(odd, saved)).toEqual({ kind: 'saved', profile: saved });
  });
});

describe('starting a local tab', () => {
  const session = (status: string) =>
    ({
      connect: vi.fn(() => Promise.resolve()),
      snapshot: () => ({ status, message: '폴더를 찾을 수 없습니다.' }),
    }) as unknown as TerminalSession;

  it('reports a tab that could not start in its folder, so no tab is left', async () => {
    const failed = vi.fn();
    await startLocal(session('error'), '/gone', failed);
    expect(failed).toHaveBeenCalledWith('폴더를 찾을 수 없습니다.');
  });

  it('leaves a started tab, and a failed tab without a folder, as they are', async () => {
    const failed = vi.fn();
    await startLocal(session('connected'), '/there', failed);
    await startLocal(session('error'), undefined, failed);
    expect(failed).not.toHaveBeenCalled();
  });
});
