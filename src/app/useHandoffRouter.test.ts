// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { HandoffContext, sessionTab, useHandoff, type HandoffPort } from '../lib/handoff';
import { blankProfile, UserError } from '../lib/ipc';
import { routeHandoff, useHandoffRouter, type HandoffTargets } from './useHandoffRouter';

const web = { ...blankProfile(), id: 'web', name: '웹 서버' };

const targets = (extra: Partial<HandoffTargets> = {}): HandoffTargets => ({
  profiles: [web],
  apiRequest: vi.fn(),
  serviceCheck: vi.fn(),
  showTab: vi.fn(() => true),
  showTransfers: vi.fn(() => true),
  focusWindow: vi.fn(() => Promise.resolve(true)),
  tunnels: vi.fn(),
  update: vi.fn(),
  agentMonitor: vi.fn(),
  installKey: vi.fn(),
  portOpenCheck: vi.fn(),
  forwardPort: vi.fn(() => true),
  askAgent: vi.fn(),
  fileSearch: vi.fn(() => true),
  ...extra,
});

describe('handoff router', () => {
  it('opens the search tab on a folder, by name or content, and refuses what it cannot search', () => {
    const fileSearch = vi.fn(() => true);
    const handoff = {
      kind: 'fileSearch',
      source: { kind: 'ssh', connectionId: 'c1' },
      root: '/srv/app',
      mode: 'name',
    } as const;
    routeHandoff(handoff, targets({ fileSearch }), vi.fn());
    expect(fileSearch).toHaveBeenCalledWith(handoff);
    const fail = vi.fn();
    const router = useHandoffRouter(targets({ fileSearch }), fail);
    router.send({ ...handoff, source: { kind: 'ftp', connectionId: 'f1' } });
    expect(fail.mock.calls).toEqual([['FTP 연결에서는 찾기를 쓸 수 없습니다.']]);
    router.send({ ...handoff, mode: 'content' });
    expect(fileSearch).toHaveBeenLastCalledWith({ ...handoff, mode: 'content' });
    useHandoffRouter(targets({ fileSearch: () => false }), fail).send(handoff);
    expect(fail).toHaveBeenLastCalledWith('그 파일을 보던 탭이 닫혀 찾기를 열지 못했습니다.');
    expect(fileSearch).toHaveBeenCalledTimes(2);
    expect(router.can('fileSearch')).toBe(true);
  });

  it('sends a service target to the service check', () => {
    const serviceCheck = vi.fn();
    const handoff = { kind: 'serviceCheck', target: 'api:443', profileId: 'web' } as const;
    routeHandoff(handoff, targets({ serviceCheck }), vi.fn());
    routeHandoff({ ...handoff, profileId: null }, targets({ profiles: [], serviceCheck }), vi.fn());
    expect(serviceCheck.mock.calls).toEqual([[handoff], [{ ...handoff, profileId: null }]]);
  });

  it('opens key installation for a session, or with none chosen yet', () => {
    const installKey = vi.fn();
    routeHandoff(
      { kind: 'installKey', keyPath: '/k/id', profileId: 'web' },
      targets({ installKey }),
      vi.fn(),
    );
    routeHandoff({ kind: 'installKey', keyPath: '/k/id' }, targets({ installKey }), vi.fn());
    expect(installKey.mock.calls).toEqual([
      [{ kind: 'installKey', keyPath: '/k/id', profileId: 'web' }],
      [{ kind: 'installKey', keyPath: '/k/id' }],
    ]);
    const fail = vi.fn();
    useHandoffRouter(targets({ installKey }), fail).send({
      kind: 'installKey',
      keyPath: '/k/id',
      profileId: 'gone',
    });
    expect(fail).toHaveBeenCalledWith('키를 등록할 세션이 삭제되었습니다.');
    expect(installKey).toHaveBeenCalledTimes(2);
  });

  it('says so when the session it came from was deleted', () => {
    const serviceCheck = vi.fn();
    const gone = { kind: 'serviceCheck', target: 'api:443', profileId: 'gone' } as const;
    expect(() => routeHandoff(gone, targets({ serviceCheck }), vi.fn())).toThrow(UserError);
    const fail = vi.fn();
    useHandoffRouter(targets({ serviceCheck }), fail).send(gone);
    expect(fail).toHaveBeenCalledWith('점검할 세션이 삭제되어 서비스 연결을 열지 못했습니다.');
    expect(serviceCheck).not.toHaveBeenCalled();
  });

  it('sends a host to the port check, from this PC or from a session', () => {
    const portOpenCheck = vi.fn();
    const handoff = { kind: 'portOpenCheck', host: 'web.example', profileId: null } as const;
    routeHandoff(handoff, targets({ profiles: [], portOpenCheck }), vi.fn());
    routeHandoff({ ...handoff, profileId: 'web' }, targets({ portOpenCheck }), vi.fn());
    expect(portOpenCheck.mock.calls).toEqual([[handoff], [{ ...handoff, profileId: 'web' }]]);
    const fail = vi.fn();
    useHandoffRouter(targets({ portOpenCheck }), fail).send({ ...handoff, profileId: 'gone' });
    expect(fail).toHaveBeenCalledWith('점검할 세션이 삭제되어 포트 개통을 열지 못했습니다.');
    expect(portOpenCheck).toHaveBeenCalledTimes(2);
  });

  it('opens a port over a terminal of the session, or says what is missing', () => {
    const handoff = { kind: 'forwardPort', profileId: 'web', host: 'db.internal', port: 5432 };
    const forwardPort = vi.fn(() => true);
    routeHandoff({ ...handoff, kind: 'forwardPort' }, targets({ forwardPort }), vi.fn());
    expect(forwardPort.mock.calls).toEqual([[handoff]]);

    // The session was deleted: nothing is looked for.
    const fail = vi.fn();
    const gone = { ...handoff, kind: 'forwardPort', profileId: 'gone' } as const;
    expect(() => routeHandoff(gone, targets({ forwardPort }), vi.fn())).toThrow(UserError);
    useHandoffRouter(targets({ forwardPort }), fail).send(gone);
    expect(forwardPort).toHaveBeenCalledOnce();

    // Its terminal dropped, or was closed, between the check and the menu.
    const dropped = vi.fn(() => false);
    useHandoffRouter(targets({ forwardPort: dropped }), fail).send({
      ...handoff,
      kind: 'forwardPort',
    });
    expect(dropped).toHaveBeenCalledOnce();
    expect(fail.mock.calls).toEqual([
      ['출발지 세션이 삭제되어 포트를 열지 못했습니다.'],
      [expect.stringContaining('연결된 터미널 탭이 없어 포트를 열지 못했습니다')],
    ]);
  });

  it('sends a draft to the chats of its server or this PC, unless the session is gone', () => {
    const askAgent = vi.fn();
    const draft = { title: '실패한 명령', text: '```text\nerror\n```' };
    const remote = { kind: 'askAgent', place: { kind: 'ssh', profileId: 'web' }, draft } as const;
    const local = { kind: 'askAgent', place: { kind: 'local' }, folder: '/w', draft } as const;
    routeHandoff(remote, targets({ askAgent }), vi.fn());
    routeHandoff(local, targets({ profiles: [], askAgent }), vi.fn());
    expect(askAgent.mock.calls).toEqual([[remote], [local]]);

    const gone = { ...remote, place: { kind: 'ssh', profileId: 'gone' } } as const;
    expect(() => routeHandoff(gone, targets({ askAgent }), vi.fn())).toThrow(UserError);
    const fail = vi.fn();
    useHandoffRouter(targets({ askAgent }), fail).send(gone);
    expect(fail).toHaveBeenCalledWith('채팅을 열 세션이 삭제되어 에이전트에게 물을 수 없습니다.');
    expect(askAgent).toHaveBeenCalledTimes(2);
  });

  it('offers handing on only where a router listens', () => {
    let seen: HandoffPort | null = null;
    const Probe = () => {
      seen = useHandoff();
      return null;
    };
    renderToStaticMarkup(createElement(Probe));
    expect(seen!.can('serviceCheck')).toBe(false);
    const router = useHandoffRouter(targets(), vi.fn());
    renderToStaticMarkup(createElement(HandoffContext, { value: router }, createElement(Probe)));
    expect(seen!.can('serviceCheck')).toBe(true);
    expect(seen!.can('installKey')).toBe(true);
    expect(seen!.can('portOpenCheck')).toBe(true);
    expect(seen!.can('forwardPort')).toBe(true);
    expect(seen!.can('askAgent')).toBe(true);
  });

  it('goes back to where an activity happened, or says it is gone', async () => {
    const to = targets({ showTab: vi.fn(() => false), showTransfers: vi.fn(() => false) });
    const fail = vi.fn();
    const router = useHandoffRouter(to, fail);
    router.send({ kind: 'tab', tab: { kind: 'chat', id: 'c1' } });
    router.send({ kind: 'transfers', profileId: 'web' });
    router.send({ kind: 'tunnels' });
    router.send({ kind: 'update' });
    expect(to.showTab).toHaveBeenCalledWith({ kind: 'chat', id: 'c1' });
    expect(to.showTransfers).toHaveBeenCalledWith('web');
    expect(to.tunnels).toHaveBeenCalledOnce();
    expect(to.update).toHaveBeenCalledOnce();
    expect(fail.mock.calls).toEqual([
      ['그 탭은 이미 닫혔습니다.'],
      [expect.stringContaining('전송 목록을 보여 줄 수 없습니다')],
    ]);
  });

  it('finds a tab or transfer moved to its own window through its connection', async () => {
    const fail = vi.fn();
    const focusWindow = vi.fn((label: string) => Promise.resolve(label === 'terminal-c1'));
    const router = useHandoffRouter(
      targets({ showTab: () => false, showTransfers: () => false, focusWindow }),
      fail,
    );
    router.send(sessionTab('t1', 'c1'));
    router.send(sessionTab('t2', 'c2'));
    router.send({ kind: 'transfers', profileId: 'web', connectionId: 'c1' });
    await Promise.resolve();
    await Promise.resolve();
    expect(focusWindow.mock.calls).toEqual([['terminal-c1'], ['terminal-c2'], ['terminal-c1']]);
    expect(fail.mock.calls).toEqual([['그 탭은 이미 닫혔습니다.']]);
  });

  it('reports a closed window once the lookup answers', async () => {
    const fail = vi.fn();
    const router = useHandoffRouter(targets({ focusWindow: () => Promise.resolve(false) }), fail);
    router.send({ kind: 'window', label: 'terminal-1' });
    await Promise.resolve();
    await Promise.resolve();
    expect(fail).toHaveBeenCalledWith('그 창은 이미 닫혔습니다.');
  });
});
