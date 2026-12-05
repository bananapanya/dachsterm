// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Terminal } from '@xterm/xterm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentSignQueue } from './agentSign';
import { PaneAttention } from './PaneAttention';
import { ProgramStatus } from './programStatus';
import type { TerminalSession } from './session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../../lib/ipc', () => ({
  desktop: false,
  call: vi.fn(() => Promise.resolve()),
  errorText: (e: unknown) => String(e),
}));

const roots: Root[] = [];

function setup(status = 'connected') {
  const programStatus = new ProgramStatus();
  const profile = { name: 'server' };
  const agentSign = new AgentSignQueue({
    terminal: { textarea: null } as unknown as Terminal,
    profile,
    tabId: 't1',
    connectionId: 'c1',
    notice: () => {},
  });
  const state = { status };
  const session = {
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
  act(() => root.render(<PaneAttention session={session} />));
  const report = (body: string) => act(() => programStatus.report(body));
  const outline = () => host.querySelector<HTMLElement>('.pane-attention')?.dataset.state ?? null;
  return { programStatus, report, outline };
}

describe('pane attention outline (AW.3)', () => {
  afterEach(() => {
    act(() => roots.splice(0).forEach((root) => root.unmount()));
  });

  it('follows what the program reports, and leaves working to the badge', async () => {
    const { report, outline } = setup();
    expect(outline()).toBeNull();
    await report('state=working');
    expect(outline()).toBeNull();
    await report('state=blocked:kind=question');
    expect(outline()).toBe('blocked');
    await report('state=error');
    expect(outline()).toBe('error');
    await report('state=done');
    expect(outline()).toBe('done');
  });

  it('goes away once the user has seen a result', async () => {
    const { programStatus, report, outline } = setup();
    await report('state=done');
    await act(() => programStatus.acknowledge());
    expect(outline()).toBeNull();
  });

  it('shows nothing for a tab that is not connected', async () => {
    const { report, outline } = setup('closed');
    await report('state=blocked');
    expect(outline()).toBeNull();
  });
});
