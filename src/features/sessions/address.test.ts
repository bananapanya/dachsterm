import { describe, expect, it } from 'vitest';
import { blankProfile } from '../../lib/ipc';
import { parseAddress, withAddress } from './address';

describe('a pasted server address', () => {
  it.each([
    ['server.example.com', { host: 'server.example.com' }],
    ['  10.0.0.5 ', { host: '10.0.0.5' }],
    ['deploy@10.0.0.5', { host: '10.0.0.5', username: 'deploy' }],
    ['deploy@10.0.0.5:2222', { host: '10.0.0.5', username: 'deploy', port: 2222 }],
    ['ssh://deploy@host:22/', { host: 'host', username: 'deploy', port: 22 }],
    ['ssh -p 2222 deploy@host', { host: 'host', username: 'deploy', port: 2222 }],
    ['ssh deploy@host uptime', { host: 'host', username: 'deploy' }],
    ['ssh -p2222 -A -l deploy host', { host: 'host', username: 'deploy', port: 2222 }],
    ['ssh -i "C:/my keys/id" -o A=b u@h', { host: 'h', username: 'u', keyPath: 'C:/my keys/id' }],
    ['::1', { host: '::1' }],
    ['root@[fe80::1]:2200', { host: 'fe80::1', username: 'root', port: 2200 }],
    ['user@corp@host', { host: 'host', username: 'user@corp' }],
  ])('%s', (text, expected) => expect(parseAddress(text)).toEqual(expected));

  it('refuses text without a host and never keeps a password', () => {
    expect(parseAddress('')).toBeNull();
    expect(parseAddress('ssh -p 22')).toBeNull();
    expect(parseAddress('my server')).toBeNull();
    expect(parseAddress('u:secret@h')).toEqual({ host: 'h', username: 'u' });
  });

  it('fills only the fields the address names', () => {
    const p = { ...blankProfile(), username: 'me', port: 2022 };
    expect(withAddress(p, 'host')).toMatchObject({ host: 'host', username: 'me', port: 2022 });
    expect(withAddress(p, 'host:70000')).toMatchObject({ host: 'host', port: 2022 });
    expect(withAddress(p, 'ssh -i ~/.ssh/id host')).toMatchObject({ auth: 'key', keyPath: '' });
    const serial = { ...p, protocol: 'serial' as const };
    expect(withAddress(serial, 'a@b:1')).toMatchObject({ host: 'a@b:1', username: 'me' });
  });
});
