import { describe, expect, it } from 'vitest';
import { blankProfile, type Profile } from '../lib/ipc';
import { tunnelTerminal } from './tunnelTerminal';

const web: Profile = { ...blankProfile(), id: 'web', host: 'web.example', username: 'deploy' };
const tab = (profile: Profile, status = 'connected', kind = 'ssh') =>
  ({ kind, profile, snapshot: () => ({ status }) }) as Parameters<typeof tunnelTerminal>[0][number];

describe('the terminal a tunnel runs over', () => {
  it('is a connected SSH tab of that session', () => {
    const other = tab({ ...web, id: 'db' });
    const mine = tab({ ...web, favorite: true });
    expect(tunnelTerminal([other, mine], web)).toBe(mine);
  });

  it('is not a tab that dropped, is still connecting, or is another kind of tab', () => {
    const tabs = [
      tab(web, 'closed'),
      tab(web, 'error'),
      tab(web, 'connecting'),
      tab(web, 'connected', 'pod'),
      tab(web, 'connected', 'local'),
    ];
    expect(tunnelTerminal(tabs, web)).toBeUndefined();
    expect(tunnelTerminal([], web)).toBeUndefined();
  });

  it('is not a tab still on the server the session named before it was edited', () => {
    const before = [
      tab({ ...web, host: 'old.example' }),
      tab({ ...web, port: 2222 }),
      tab({ ...web, username: 'root' }),
      tab({ ...web, jumpIds: ['bastion'] }),
    ];
    expect(tunnelTerminal(before, web)).toBeUndefined();
    const current = tab({ ...web, jumpIds: [] });
    expect(tunnelTerminal([...before, current], web)).toBe(current);
  });
});
