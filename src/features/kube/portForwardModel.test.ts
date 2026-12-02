import { describe, expect, it } from 'vitest';
import { setLocale } from '../../lib/i18n';
import {
  endingNote,
  firstChoice,
  localUrl,
  parsePort,
  serviceOfGroup,
  startNote,
  targetLabel,
  type PortForward,
} from './portForwardModel';

const forward: PortForward = {
  id: 'f1',
  connectionId: 'c1',
  target: { namespace: 'pf', kind: 'service', name: 'web' },
  port: 80,
  localPort: 8081,
  onServer: true,
};

describe('port forward model', () => {
  it('names a target the way kubectl does', () => {
    expect(targetLabel(forward.target, 80)).toBe('svc/web:80');
    expect(targetLabel({ namespace: 'pf', kind: 'pod', name: 'web-1' })).toBe('pod/web-1');
    expect(localUrl(forward)).toBe('http://127.0.0.1:8081/');
  });

  it('finds a service only in a service group', () => {
    expect(serviceOfGroup('ns:pf/svc:web')).toEqual({
      namespace: 'pf',
      kind: 'service',
      name: 'web',
    });
    expect(serviceOfGroup('ns:pf/wl:Deployment/web')).toBeNull();
    expect(serviceOfGroup('ns:pf')).toBeNull();
    expect(serviceOfGroup('node:worker')).toBeNull();
  });

  it('explains a refusal in the app’s own words', () => {
    expect(startNote({ kind: 'refused', reason: 'forbidden' })).toContain('pods/portforward');
    expect(startNote({ kind: 'blocked', state: { kind: 'timedOut' } })).toContain('20초');
    expect(startNote({ kind: 'blocked', state: { kind: 'channelLimit' } })).toBe(
      '서버의 동시 세션 한도에 걸림',
    );
    expect(startNote({ kind: 'blocked', state: { kind: 'unknown', message: 'odd' } })).toBe('odd');
  });

  it('says nothing when the user closed a forward', () => {
    expect(endingNote(forward, { kind: 'closed' })).toBeNull();
    expect(endingNote(forward, { kind: 'exited', message: 'error: lost connection to pod' })).toBe(
      'svc/web:80 포워딩이 끝났습니다. error: lost connection to pod',
    );
    expect(endingNote(forward, { kind: 'disconnected' })).toContain('연결이 끊겼습니다');
  });

  it('follows the display language and keeps what kubectl said as it is', () => {
    setLocale('en');
    try {
      expect(startNote({ kind: 'refused', reason: 'noSuchPort' })).toBe(
        'The target does not have that port.',
      );
      expect(
        endingNote(forward, { kind: 'exited', message: 'error: lost connection to pod' }),
      ).toBe('Forwarding of svc/web:80 ended. error: lost connection to pod');
    } finally {
      setLocale('ko');
    }
  });

  it('takes only a whole port number in range', () => {
    expect(parsePort(' 8080 ')).toBe(8080);
    for (const bad of ['', '0', '65536', '80a', '-1', '1.5', '123456']) {
      expect(parsePort(bad)).toBeNull();
    }
  });

  it('chooses for the user only when there is one port', () => {
    expect(firstChoice([{ port: 80, name: 'http', note: '' }])).toBe(80);
    expect(
      firstChoice([
        { port: 80, name: 'http', note: '' },
        { port: 9090, name: 'alt', note: '' },
      ]),
    ).toBeNull();
    expect(firstChoice([])).toBeNull();
  });
});
