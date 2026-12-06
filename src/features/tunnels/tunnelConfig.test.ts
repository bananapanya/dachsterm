import { describe, expect, it } from 'vitest';
import type { TunnelStatus } from './serverPorts';
import { tunnelRequest, type TunnelConfig } from './tunnelConfig';

const config: TunnelConfig = {
  id: 'web',
  name: 'Web',
  profileId: 'ssh',
  kind: 'local',
  host: 'service.internal',
  port: 0,
  targetPort: 443,
  autoStart: false,
};
const running: TunnelStatus = {
  ...config,
  id: 'connection:web',
  connectionId: 'connection',
  port: 51081,
  status: 'running',
  message: '',
};

describe('request from a tunnel', () => {
  it('uses the listener on the side where it actually opened', () => {
    expect(tunnelRequest(config, [running])).toEqual({
      url: 'https://127.0.0.1:51081/',
      profileId: null,
    });
    expect(tunnelRequest({ ...config, kind: 'remote' }, [running])).toEqual({
      url: 'https://127.0.0.1:51081/',
      profileId: 'ssh',
    });
  });
  it('uses the destination directly until a listener is running', () => {
    expect(tunnelRequest(config, [{ ...running, status: 'starting' }])).toEqual({
      url: 'https://service.internal/',
      profileId: 'ssh',
    });
    expect(tunnelRequest({ ...config, kind: 'remote', host: '::1' }, [])).toEqual({
      url: 'https://[::1]/',
      profileId: null,
    });
    expect(tunnelRequest({ ...config, kind: 'dynamic' }, [running])).toBeNull();
  });
});
