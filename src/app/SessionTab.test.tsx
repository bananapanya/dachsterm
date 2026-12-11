// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Terminal } from '@xterm/xterm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import { ProgramStatus } from '../features/terminal/programStatus';
import { AgentSignQueue } from '../features/terminal/agentSign';
import { noteAgentFolder } from './agentTabFolder';
import { SessionTab } from './SessionTab';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../lib/ipc', () => ({
  desktop: false,
  call: vi.fn(() => Promise.resolve()),
  errorText: (e: unknown) => String(e),
}));

function setup() {
  const programStatus = new ProgramStatus();
  const state = { status: 'connected' };
  const profile = { name: 'server' };
  const agentSign = new AgentSignQueue({
    terminal: { textarea: null } as unknown as Terminal,
    profile,
    tabId: 't1',
    connectionId: 'c1',
    notice: () => {},
  });
  const session = {
    // A kind without a session log, so no log status is watched.
    kind: 'ftp',
    programStatus,
    agentSign,
    connectionId: 'c1',
    profile,
    subscribe: () => () => {},
    snapshot: () => state,
  } as unknown as TerminalSession;
  const host = document.createElement('div');
  const root = createRoot(host);
  roots.push(root);
  const render = (active: boolean) =>
    act(() =>
      root.render(
        <SessionTab session={session} active={active} select={() => {}} close={() => {}} />,
      ),
    );
  const report = (body: string) => act(() => programStatus.report(body));
  // A connected tab shows a dot and names its state for screen readers; a program shows its badge.
  const label = () => host.querySelector('[role=tab] small, [role=tab] .sr-only')?.textContent;
  return { programStatus, agentSign, render, report, label, host, session };
}
const roots: Root[] = [];

describe('session tab status', () => {
  afterEach(() => {
    act(() => roots.splice(0).forEach((root) => root.unmount()));
  });

  it('keeps a result on the open tab until the user acts', async () => {
    const { programStatus, render, report, label } = setup();
    await render(true);
    expect(label()).toBe('연결됨');
    await report('state=working');
    expect(label()).toBe('작업 중');
    await report('state=done');
    expect(label()).toBe('완료');
    await act(() => programStatus.acknowledge());
    expect(label()).toBe('연결됨');
  });

  it('clears a result when its tab is opened', async () => {
    const { render, report, label } = setup();
    await render(false);
    await report('state=done');
    expect(label()).toBe('완료');
    await render(true);
    expect(label()).toBe('연결됨');
  });

  it('colors the name of a tab out of sight that wants the user, and not the open one (AW.3)', async () => {
    const { render, report, host } = setup();
    const tab = () => host.querySelector('.session-tab')!;
    await render(false);
    await report('state=working');
    expect(tab().className).not.toMatch(/attention-/);
    await report('state=blocked');
    expect(tab().classList.contains('attention-blocked')).toBe(true);
    await render(true);
    expect(tab().className).not.toMatch(/attention-/);
  });

  it('keeps showing a program that waits for the user when its tab is opened', async () => {
    const { render, report, label } = setup();
    await render(false);
    await report('state=blocked');
    await render(true);
    expect(label()).toBe('입력 대기');
  });

  it('counts running subagents while there are any, and names them in its tooltip (AC.8)', async () => {
    const { programStatus, render, host } = setup();
    await render(false);
    const signal = (action: 'start' | 'stop', id: string) =>
      act(() => programStatus.subagents.signal({ action, id, type: 'Explore' }));
    await signal('start', 'a');
    await signal('start', 'b');
    await signal('stop', 'a');
    const shown = () => host.querySelector<HTMLElement>('.program-subagents');
    expect(shown()?.textContent).toBe('서브 1');
    expect(host.querySelector('[role=tab]')?.getAttribute('aria-label')).toBe('server 서브 1');
    await act(() => shown()!.dispatchEvent(new Event('pointerover', { bubbles: true })));
    expect(shown()?.title.split('\n')).toEqual([
      expect.stringMatching(/^Explore · 실행 중 · /),
      expect.stringMatching(/^Explore · 끝남 · /),
    ]);
    await signal('stop', 'b');
    expect(shown()).toBeNull();
  });

  it('shows a sign request on its own connection as waiting for the user', async () => {
    const { agentSign, render, label } = setup();
    await render(false);
    const request = (id: string, owner: string) =>
      act(() =>
        agentSign.add(
          {
            type: 'agentSign',
            request: id,
            session: 'server',
            key: 'k',
            fingerprint: 'f',
            loginUser: null,
            namespace: null,
            hostKey: null,
            source: 'system',
            local: false,
            passphrase: false,
            seconds: 60,
          },
          owner,
        ),
      );
    await request('old', 'before-reconnect');
    expect(label()).toBe('연결됨');
    await request('now', 'c1');
    expect(label()).toBe('입력 대기');
    const now = agentSign.snapshot()[1];
    if (now.type !== 'agentSign') throw new Error('a sign request');
    await act(() => agentSign.answer(now, { decision: 'deny' }));
    expect(label()).toBe('연결됨');
  });

  it('names a tab opened for an agent by its folder, with the place in its tooltip', async () => {
    const { session, render, host } = setup();
    noteAgentFolder(session, {
      launch: { folder: '/Users/me/Work/workspace-mobile', command: 'claude' },
    });
    await render(false);
    const tab = host.querySelector<HTMLElement>('[role=tab]')!;
    expect(host.querySelector('.workspace-tab-title')?.textContent).toBe('workspace-mobile');
    expect(tab.title).toBe('server · /Users/me/Work/workspace-mobile');
    expect(host.querySelector('[aria-label="workspace-mobile 탭 닫기"]')).not.toBeNull();
  });

  it("closes on the first click though the group's focus would drop its badge", () => {
    const { session } = setup();
    const host = document.createElement('div');
    const focusGroup = vi.fn();
    const close = vi.fn();
    const root = createRoot(host);
    roots.push(root);
    act(() =>
      root.render(
        // The tab bar focuses its group on a pointer press, which marks a result seen.
        <div onPointerDown={focusGroup}>
          <SessionTab session={session} active select={() => {}} close={close} />
        </div>,
      ),
    );
    const button = host.querySelector<HTMLButtonElement>('[aria-label="server 탭 닫기"]')!;
    act(() => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      button.click();
    });
    expect(focusGroup).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });
});
