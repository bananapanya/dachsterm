// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import { UserError, type Profile } from '../lib/ipc';
import { agentMonitorLinks } from './agentMonitorLinks';
import type { Opening, TabPlace } from './tabOpening';
import type { AgentReview } from './useReviewTabs';

const pwsh: LocalTarget = { id: 'pwsh', name: 'PowerShell 7', kind: 'shell', follow: 'launch' };
const cmd: LocalTarget = { id: 'cmd', name: 'cmd', kind: 'shell', follow: 'none' };
const ubuntu: LocalTarget = { id: 'wsl:Ubuntu', name: 'Ubuntu', kind: 'wsl', follow: 'launch' };
const line = 'claude --resume 0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a';

const profile = (over: Partial<Profile> = {}) => ({ id: 'p1', name: 'web', ...over }) as Profile;
const sshTab = (over: Partial<Profile> = {}, status = 'connected') =>
  ({
    kind: 'ssh',
    connectionId: 'c1',
    profile: profile(over),
    snapshot: () => ({ status }),
  }) as unknown as TerminalSession;
const localTab = (target: LocalTarget) =>
  ({
    kind: 'local',
    connectionId: 'l1',
    localTarget: target,
    profile: profile({ id: 'local' }),
  }) as unknown as TerminalSession;

function links(sessions: TerminalSession[], profiles: Profile[] = []) {
  const opened: [TabPlace, Opening][] = [];
  const reviewed: AgentReview[] = [];
  const locals = vi.fn(async () => [cmd, pwsh, ubuntu]);
  const made = agentMonitorLinks({
    sessions,
    profiles,
    workspace: { open: () => {} },
    folders: { openHere: () => {} },
    openTab: (place, opening) => void opened.push([place, opening]),
    locals,
    reviews: { openAgent: (review) => void reviewed.push(review) },
  });
  return { made, opened, locals, reviewed };
}

describe('continuing an ended session from the monitor', () => {
  it('opens the saved session of a connected server and types cd and the line', async () => {
    const saved = profile({ name: 'web (saved)' });
    const { made, opened } = links([sshTab()], [saved]);
    await made.resumeAt('ssh:c1', '/srv/app', line)!();
    expect(opened).toEqual([
      [{ kind: 'saved', profile: saved }, { launch: { folder: '/srv/app', command: line } }],
    ]);
  });

  it('cannot open on a server without a tab or one that only attaches to tmux', () => {
    expect(links([]).made.resumeAt('ssh:c1', '/srv/app', line)).toBeNull();
    expect(links([sshTab({ tmuxSession: 'main' })]).made.resumeAt('ssh:c1', '/a', line)).toBeNull();
  });

  it('starts a shell of this PC or a distribution in the folder, with or without a tab', async () => {
    const none = links([]);
    await none.made.resumeAt('wsl:Ubuntu', '/home/u/app', line)!();
    await none.made.resumeAt('local', 'E:\\Work\\app', line)!();
    expect(none.opened).toEqual([
      [
        { kind: 'local', target: ubuntu },
        { folder: '/home/u/app', launch: { folder: '', command: line } },
      ],
      // The first shell of this PC when no tab shows one.
      [
        { kind: 'local', target: cmd },
        { folder: 'E:\\Work\\app', launch: { folder: '', command: line } },
      ],
    ]);
    const open = links([localTab(pwsh)]);
    await open.made.resumeAt('local', 'E:\\Work\\app', line)!();
    expect(open.opened[0][0]).toEqual({ kind: 'local', target: pwsh });
    expect(open.locals).not.toHaveBeenCalled();
  });

  it('says why when the distribution is no longer there', async () => {
    const { made, opened } = links([]);
    const run = made.resumeAt('wsl:Gone', '/home/u', line)!();
    await expect(run).rejects.toBeInstanceOf(UserError);
    expect(opened).toEqual([]);
  });
});

describe("reviewing a running session's changes from the monitor", () => {
  const session = (machine: string, cwd: string) => ({
    machine,
    program: 'claude' as const,
    sessionId: '0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a',
    name: 'fix login',
    cwd,
  });

  it("reads a server through its connected tab, where the tab's chats would be", async () => {
    const { made, reviewed } = links([sshTab()]);
    await made.reviewAt(session('ssh:c1', '/srv/app'))!();
    expect(reviewed).toEqual([
      {
        ...session('ssh:c1', '/srv/app'),
        source: { kind: 'ssh', connectionId: 'c1' },
        chat: { kind: 'ssh', profileId: 'p1' },
      },
    ]);
  });

  it('cannot read a server without a connected tab', () => {
    expect(links([]).made.reviewAt(session('ssh:c1', '/srv/app'))).toBeNull();
    expect(links([sshTab({}, 'closed')]).made.reviewAt(session('ssh:c1', '/a'))).toBeNull();
  });

  it('reads this PC and a distribution without a tab; only this PC has chats', async () => {
    const { made, reviewed } = links([]);
    await made.reviewAt(session('local', 'E:\\Work\\app'))!();
    await made.reviewAt(session('wsl:Ubuntu', '/home/u/app'))!();
    expect(reviewed.map((r) => [r.source, r.chat])).toEqual([
      [{ kind: 'local', targetId: 'cmd' }, { kind: 'local' }],
      [{ kind: 'local', targetId: 'wsl:Ubuntu' }, null],
    ]);
    await expect(made.reviewAt(session('wsl:Gone', '/home/u'))!()).rejects.toBeInstanceOf(
      UserError,
    );
  });
});
