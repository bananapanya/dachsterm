// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultFavoriteName } from '../features/agents/agentHere';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { Profile } from '../lib/ipc';
import { favoriteOf, workspaceAt } from './chatFavorites';
import {
  agentOpening,
  favoriteCommand,
  favoritePlaceOf,
  MAX_FAVORITES,
  readFavorites,
  tabPlaceOf,
  thisPc,
  withFavorite,
  writeFavorites,
  type FolderFavorite,
} from './folderFavorites';

const storeKey = 'dachsterm.folderFavorites';
const server = { id: 'p1', name: '개발 서버' } as Profile;
const pwsh: LocalTarget = { id: 'pwsh', name: 'PowerShell 7', kind: 'shell', follow: 'launch' };
const favorite = (over: Partial<FolderFavorite> = {}): FolderFavorite => ({
  id: 'f1',
  name: 'app',
  place: { kind: 'saved', profileId: 'p1' },
  folder: '/srv/app',
  agent: { program: 'claude', mode: 'default', start: 'new' },
  ...over,
});

beforeEach(() => localStorage.clear());

describe('folder favorites', () => {
  it('reads back what was written, and leaves out entries it cannot use', () => {
    const local = favorite({
      id: 'f2',
      place: { kind: 'local', targetId: 'pwsh' },
      folder: 'E:\\Work\\web',
      agent: { program: 'codex', mode: 'auto', start: 'continue' },
    });
    expect(writeFavorites([favorite(), local])).toBe(true);
    expect(readFavorites()).toEqual([favorite(), local]);

    localStorage.setItem(
      storeKey,
      JSON.stringify([
        favorite(),
        favorite({ id: 'relative', folder: 'srv/app' }),
        favorite({ id: 'nameless', name: ' ' }),
        { ...favorite({ id: 'other' }), agent: { program: 'vim' } },
        { ...favorite({ id: 'noplace' }), place: { kind: 'saved' } },
        'text',
      ]),
    );
    expect(readFavorites().map((f) => f.id)).toEqual(['f1']);
  });

  it('reads a damaged list as empty and an unknown mode as the plain one', () => {
    localStorage.setItem(storeKey, 'not json');
    expect(readFavorites()).toEqual([]);
    localStorage.setItem(storeKey, '{"a":1}');
    expect(readFavorites()).toEqual([]);
    localStorage.setItem(
      storeKey,
      JSON.stringify([{ ...favorite(), agent: { program: 'claude', mode: 'gone', start: 7 } }]),
    );
    expect(readFavorites()[0].agent).toEqual({ program: 'claude', mode: 'default', start: 'new' });
  });

  it('replaces the favorite for the same place, folder and agent instead of adding another', () => {
    const list = [favorite()];
    const again = favorite({ id: 'new', name: 'renamed' });
    expect(withFavorite(list, again)).toEqual([{ ...again, id: 'f1' }]);
    const codex = favorite({ id: 'c', agent: { program: 'codex', mode: 'default', start: 'new' } });
    expect(withFavorite(list, codex)).toEqual([favorite(), codex]);
  });

  it('drops another favorite that an edit makes the same', () => {
    const other = favorite({ id: 'f2', folder: '/srv/web' });
    const edited = favorite({ folder: '/srv/web', name: 'web' });
    expect(withFavorite([favorite(), other], edited)).toEqual([edited]);
  });

  it('keeps no more than the limit', () => {
    const full = Array.from({ length: MAX_FAVORITES }, (_, i) =>
      favorite({ id: `f${i}`, folder: `/srv/${i}` }),
    );
    expect(withFavorite(full, favorite({ id: 'x', folder: '/srv/new' }))).toBeNull();
    expect(withFavorite(full, favorite({ id: 'f3', folder: '/srv/3', name: 'b' }))).not.toBeNull();
  });

  it('opens on the session or shell it was kept for, while that still exists', () => {
    expect(tabPlaceOf(favorite(), [server], [])).toEqual({ kind: 'saved', profile: server });
    const local = favorite({ place: { kind: 'local', targetId: 'pwsh' } });
    expect(tabPlaceOf(local, [], [pwsh])).toEqual({ kind: 'local', target: pwsh });
    expect(tabPlaceOf(favorite(), [], [pwsh])).toBeNull();
    expect(tabPlaceOf(local, [server], [])).toBeNull();
  });

  it('types cd and the agent on a server, and starts a shell of this PC in the folder', () => {
    const command = favoriteCommand(
      favorite({ agent: { program: 'claude', mode: 'default', start: 'continue' } }),
    );
    expect(command).toBe('claude --continue');
    expect(agentOpening({ kind: 'saved', profile: server }, '/srv/app', command)).toEqual({
      beside: undefined,
      launch: { folder: '/srv/app', command },
    });
    expect(agentOpening({ kind: 'local', target: pwsh }, 'E:\\Work', command)).toEqual({
      beside: undefined,
      folder: 'E:\\Work',
      launch: { folder: '', command },
    });
    expect(agentOpening({ kind: 'local', target: pwsh }, '', command).folder).toBeUndefined();
  });

  it('keeps a favorite that opens a chat apart from one that starts a terminal', () => {
    const chat = favorite({ id: 'f2', chat: true });
    expect(withFavorite([favorite()], chat)).toEqual([favorite(), chat]);
    expect(writeFavorites([chat])).toBe(true);
    expect(readFavorites()).toEqual([chat]);
    // No chat runs inside a distribution, so such an entry reads as a terminal's.
    const wsl = favorite({ place: { kind: 'local', targetId: 'wsl:Ubuntu' }, chat: true });
    writeFavorites([wsl]);
    expect(readFavorites()[0].chat).toBeUndefined();
    expect(workspaceAt(wsl)).toBeNull();
    expect(workspaceAt(chat)).toEqual({
      kind: 'ssh',
      profileId: 'p1',
      folder: '/srv/app',
      program: 'claude',
    });
  });

  it('opens a terminal for this PC in its first shell', () => {
    const wsl: LocalTarget = { id: 'wsl:U', name: 'U', kind: 'wsl', follow: 'launch' };
    const kept = favoriteOf({ kind: 'local', folder: '/Users/me/app', program: 'codex' }, '이 PC');
    expect(kept).toMatchObject({ name: 'app', place: thisPc, chat: true });
    expect(tabPlaceOf(kept, [], [wsl, pwsh])).toEqual({ kind: 'local', target: pwsh });
  });

  it('keeps no favorite for the cluster tab of this PC', () => {
    expect(favoritePlaceOf({ kind: 'saved', profile: server })).toEqual({
      kind: 'saved',
      profileId: 'p1',
    });
    expect(favoritePlaceOf({ kind: 'local', target: pwsh })).toEqual({
      kind: 'local',
      targetId: 'pwsh',
    });
    const cluster = { kind: 'local', target: pwsh, cluster: {} } as Parameters<
      typeof favoritePlaceOf
    >[0];
    expect(favoritePlaceOf(cluster)).toBeNull();
  });

  it('names a favorite after its folder, or its session for the login folder', () => {
    expect(defaultFavoriteName('/srv/my app/', '개발 서버')).toBe('my app');
    expect(defaultFavoriteName('E:\\Work\\dachsterm', 'PowerShell')).toBe('dachsterm');
    expect(defaultFavoriteName('', '개발 서버')).toBe('개발 서버');
  });
});
