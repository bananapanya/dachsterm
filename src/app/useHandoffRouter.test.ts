// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { HandoffContext, useHandoff, type HandoffPort } from '../lib/handoff';
import { blankProfile, UserError } from '../lib/ipc';
import { routeHandoff, useHandoffRouter } from './useHandoffRouter';

const web = { ...blankProfile(), id: 'web', name: '웹 서버' };

describe('handoff router', () => {
  it('sends a service target to the service check', () => {
    const serviceCheck = vi.fn();
    const handoff = { kind: 'serviceCheck', target: 'api:443', profileId: 'web' } as const;
    routeHandoff(handoff, { profiles: [web], serviceCheck });
    routeHandoff({ ...handoff, profileId: null }, { profiles: [], serviceCheck });
    expect(serviceCheck.mock.calls).toEqual([[handoff], [{ ...handoff, profileId: null }]]);
  });

  it('says so when the session it came from was deleted', () => {
    const serviceCheck = vi.fn();
    const gone = { kind: 'serviceCheck', target: 'api:443', profileId: 'gone' } as const;
    expect(() => routeHandoff(gone, { profiles: [web], serviceCheck })).toThrow(UserError);
    const fail = vi.fn();
    useHandoffRouter({ profiles: [web], serviceCheck }, fail).send(gone);
    expect(fail).toHaveBeenCalledWith('점검할 세션이 삭제되어 서비스 연결을 열지 못했습니다.');
    expect(serviceCheck).not.toHaveBeenCalled();
  });

  it('offers handing on only where a router listens', () => {
    let seen: HandoffPort | null = null;
    const Probe = () => {
      seen = useHandoff();
      return null;
    };
    renderToStaticMarkup(createElement(Probe));
    expect(seen!.can('serviceCheck')).toBe(false);
    const router = useHandoffRouter({ profiles: [], serviceCheck: vi.fn() }, vi.fn());
    renderToStaticMarkup(createElement(HandoffContext, { value: router }, createElement(Probe)));
    expect(seen!.can('serviceCheck')).toBe(true);
  });
});
