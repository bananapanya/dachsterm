import { describe, expect, it } from 'vitest';
import { ProgramStatus } from '../features/terminal/programStatus';
import type { TerminalSession } from '../features/terminal/session';
import { blankProfile } from '../lib/ipc';
import { captureLastWork, workCount, type LastWorkSources } from './lastWorkCapture';
import { rememberRestored } from './restoredTabs';

const fake = (tabId: string, directory?: string) =>
  ({
    tabId,
    kind: 'ssh',
    connectionId: `c-${tabId}`,
    profile: { ...blankProfile(), id: `p-${tabId}`, name: `name-${tabId}` },
    fileLocation: () => undefined,
    snapshot: () => ({ status: 'connected', directory }),
    programStatus: new ProgramStatus(),
  }) as unknown as TerminalSession;
const sources = (sessions: TerminalSession[], more: Partial<LastWorkSources> = {}) => ({
  layout: {
    root: {
      type: 'group' as const,
      id: 'g',
      tabs: sessions.map((s) => ({ kind: 'session' as const, tabId: s.tabId })),
      active: '',
    },
    focused: 'g',
  },
  sessions,
  chat: () => undefined,
  windows: [],
  tunnels: [],
  configs: [],
  ...more,
});

describe('the last work as it is now', () => {
  it('keeps each tab’s agent, and what a restored tab was saved with until it knows itself', () => {
    const live = fake('a', '/srv');
    live.programStatus.noteStart({ program: 'claude', mode: 'plan' });
    const restored = fake('b');
    rememberRestored(restored, { folder: '/home/x', agent: { program: 'codex' } });
    const data = captureLastWork(sources([live, restored]))!;
    expect(data.v).toBe(2);
    expect(data.root).toEqual({
      type: 'group',
      active: 0,
      tabs: [
        {
          kind: 'saved',
          profileId: 'p-a',
          label: 'name-a',
          folder: '/srv',
          agent: { program: 'claude', mode: 'plan' },
        },
        {
          kind: 'saved',
          profileId: 'p-b',
          label: 'name-b',
          folder: '/home/x',
          agent: { program: 'codex' },
        },
      ],
    });
    expect(workCount(data)).toEqual({ tabs: 2, agents: 2 });
  });

  it('keeps the windows, and a restored tab bound for a window as that window', () => {
    const pending = fake('w');
    rememberRestored(pending, { folder: '/w', window: { x: 1, y: 2, width: 800, height: 600 } });
    const open = {
      profileId: 'p-open',
      label: 'open',
      folder: '/o',
      agent: { program: 'claude' as const },
      bounds: null,
    };
    const data = captureLastWork(sources([pending], { windows: [open] }))!;
    // The main window has nothing left of its own.
    expect(data.root).toEqual({ type: 'group', tabs: [], active: 0 });
    expect(data.windows).toEqual([
      {
        tab: { kind: 'saved', profileId: 'p-w', label: 'name-w', folder: '/w' },
        bounds: { x: 1, y: 2, width: 800, height: 600 },
      },
      {
        tab: {
          kind: 'saved',
          profileId: 'p-open',
          label: 'open',
          folder: '/o',
          agent: { program: 'claude' },
        },
      },
    ]);
    expect(workCount(data)).toEqual({ tabs: 2, agents: 1 });
  });

  it('is nothing when no tab or window is left', () => {
    expect(captureLastWork(sources([]))).toBeNull();
  });
});
