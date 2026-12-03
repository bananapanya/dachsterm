import { describe, expect, it } from 'vitest';
import { sshSources } from './agentSources';

const tab = (
  kind: 'ssh' | 'local' | 'ftp',
  connectionId: string,
  status: string,
  name = 'srv',
) => ({
  kind,
  connectionId,
  snapshot: () => ({ status }) as never,
  profile: { name },
});

describe('agent monitor sources', () => {
  it('reads each connected SSH connection once', () => {
    expect(
      sshSources([
        tab('ssh', 'c1', 'connected', 'web'),
        tab('ssh', 'c1', 'connected', 'web'),
        tab('ssh', 'c2', 'connecting'),
        tab('ftp', 'c3', 'connected'),
        tab('local', 'c4', 'connected'),
      ]),
    ).toEqual([{ connectionId: 'c1', label: 'web' }]);
  });
});
