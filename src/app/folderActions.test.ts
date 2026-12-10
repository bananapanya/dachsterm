import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import {
  folderMenu,
  folderTerminal,
  insertBlocked,
  openHereBlocked,
  type FolderMenuActions,
  type FolderTab,
} from './folderActions';

const tab = (
  kind: FolderTab['kind'],
  profile: FolderTab['profile'] = {},
  localTarget?: FolderTab['localTarget'],
): FolderTab => ({ kind, profile, localTarget });
const shell = { id: 'default-shell', name: 'zsh', kind: 'shell', follow: 'typed' } as const;
const wsl = { id: 'wsl:Ubuntu', name: 'Ubuntu', kind: 'wsl', follow: 'launch' } as const;

const tabs = {
  local: tab('local', {}, shell),
  wsl: tab('local', {}, wsl),
  ssh: tab('ssh'),
  tmux: tab('ssh', { tmuxSession: 'main' }),
  kube: tab('ssh', { workspace: 'kubernetes' }),
  localCluster: tab('local', { workspace: 'kubernetes' }, shell),
  ftp: tab('ftp'),
  pod: tab('pod'),
  telnet: tab('telnet'),
};

function actions(editor = true) {
  const ran: string[] = [];
  const note = (name: string) => (path: string) => void ran.push(`${name} ${path}`);
  const list: FolderMenuActions = {
    openHere: note('here'),
    insertPath: note('insert'),
    openInEditor: editor ? note('editor') : undefined,
    openChat: note('chat'),
    startAgent: note('agent'),
  };
  return { ran, list };
}
const labels = (which: FolderTab, editor = true) =>
  folderMenu(which, '/srv/app', actions(editor).list).map((item) => item.label);

describe('named workspace folders in the menu', () => {
  const named = (has: boolean) => {
    const ran: string[] = [];
    const list: FolderMenuActions = {
      ...actions().list,
      workspaceFolder: {
        has: () => has,
        add: (path) => void ran.push(`add ${path}`),
        remove: (path) => void ran.push(`remove ${path}`),
      },
    };
    return { ran, list };
  };

  it('adds a folder of a server or a shell of this PC while a workspace is open', () => {
    for (const which of [tabs.ssh, tabs.local, tabs.wsl, tabs.tmux]) {
      const { ran, list } = named(false);
      const items = folderMenu(which, '/srv/app', list);
      const last = items.at(-1)!;
      expect(last).toMatchObject({ label: '작업 공간 폴더로 추가…', separated: true });
      last.run();
      expect(ran).toEqual(['add /srv/app']);
    }
  });

  it('drops a folder that is named already, and offers nothing without a workspace or place', () => {
    const { ran, list } = named(true);
    const item = folderMenu(tabs.ssh, '/srv/app', list).at(-1)!;
    expect(item.label).toBe('작업 공간 폴더에서 빼기');
    item.run();
    expect(ran).toEqual(['remove /srv/app']);
    for (const which of [tabs.ftp, tabs.pod, tabs.telnet])
      expect(folderMenu(which, '/srv/app', list).map((i) => i.label)).not.toContain(
        '작업 공간 폴더에서 빼기',
      );
    expect(labels(tabs.ssh)).not.toContain('작업 공간 폴더로 추가…');
  });
});

describe('what a folder of a tab can be taken to', () => {
  it('opens a terminal, takes the path and opens the editor for a shell of this PC', () => {
    expect(labels(tabs.local)).toEqual([
      '여기서 터미널 열기',
      '터미널에 경로 넣기',
      '외부 편집기로 폴더 열기',
      '여기서 채팅 열기',
    ]);
    // An editor that only opens files gets no folder.
    expect(labels(tabs.local, false)).not.toContain('외부 편집기로 폴더 열기');
  });

  it('gives WSL the terminal items only: its folders are not on this PC', () => {
    expect(labels(tabs.wsl)).toEqual(['여기서 터미널 열기', '터미널에 경로 넣기']);
  });

  it('opens a new SSH tab in the folder, never an editor', () => {
    expect(labels(tabs.ssh)).toEqual([
      '여기서 터미널 열기',
      '터미널에 경로 넣기',
      '여기서 채팅 열기',
      '에이전트 시작…',
    ]);
  });

  it('does not offer a new terminal on a tmux connection, whose session may already exist', () => {
    expect(labels(tabs.tmux)).toEqual(['터미널에 경로 넣기', '여기서 채팅 열기', '에이전트 시작…']);
    expect(openHereBlocked(tabs.tmux)).toMatch(/tmux/);
    expect(insertBlocked(tabs.tmux)).toBeNull();
  });

  it('offers no terminal item where there is no shell to see', () => {
    expect(labels(tabs.kube)).toEqual(['여기서 채팅 열기', '에이전트 시작…']);
    expect(labels(tabs.localCluster)).toEqual(['외부 편집기로 폴더 열기', '여기서 채팅 열기']);
    for (const which of [tabs.ftp, tabs.pod, tabs.telnet]) {
      expect(labels(which)).toEqual([]);
      expect(openHereBlocked(which)).not.toBeNull();
      expect(insertBlocked(which)).not.toBeNull();
    }
  });

  it('draws one line above the terminal items and one above the chat', () => {
    const lines = (which: FolderTab) =>
      folderMenu(which, '/srv/app', actions().list).map((item) => !!item.separated);
    expect(lines(tabs.local)).toEqual([true, false, false, true]);
    expect(lines(tabs.tmux)).toEqual([true, true, false]);
  });

  it('runs each item on the folder it was opened for', () => {
    const { ran, list } = actions();
    for (const item of folderMenu(tabs.local, '/Users/me/my dir', list)) item.run();
    expect(ran).toEqual([
      'here /Users/me/my dir',
      'insert /Users/me/my dir',
      'editor /Users/me/my dir',
      'chat /Users/me/my dir',
    ]);
  });
});

describe('starting Claude Code or Codex in a folder', () => {
  const withAgents = (which: FolderTab, extra: Partial<FolderMenuActions> = {}) => {
    const { ran, list } = actions();
    const items = folderMenu(which, '/srv/app', {
      ...list,
      agentHere: (path, agent) => void ran.push(`${agent} ${path}`),
      ...extra,
    });
    return { ran, items };
  };

  it('follows the terminal item wherever a new terminal can start there', () => {
    for (const which of [tabs.local, tabs.wsl, tabs.ssh]) {
      const { ran, items } = withAgents(which);
      expect(items.slice(0, 3).map((item) => item.label)).toEqual([
        '여기서 터미널 열기',
        '여기서 Claude Code 열기…',
        '여기서 Codex 열기…',
      ]);
      items[1].run();
      items[2].run();
      expect(ran).toEqual(['claude /srv/app', 'codex /srv/app']);
    }
  });

  it('is not offered where no new terminal can start', () => {
    for (const which of [tabs.tmux, tabs.kube, tabs.ftp, tabs.pod, tabs.telnet])
      expect(withAgents(which).items.map((item) => item.label)).not.toContain(
        '여기서 Claude Code 열기…',
      );
  });

  it('leaves out the path and the chat for files with no tab behind them', () => {
    const { items } = withAgents(tabs.local, {
      insertPath: undefined,
      openInEditor: undefined,
      openChat: undefined,
    });
    expect(items.map((item) => item.label)).toEqual([
      '여기서 터미널 열기',
      '여기서 Claude Code 열기…',
      '여기서 Codex 열기…',
    ]);
  });
});

describe('searching under a folder', () => {
  const searching = (which: FolderTab) => {
    const { ran, list } = actions();
    const items = folderMenu(which, '/srv/app', {
      ...list,
      search: (path) => ran.push(`search ${path}`),
    });
    return { ran, items };
  };

  it('is offered for a server, a shell of this PC and WSL, after the terminal items', () => {
    for (const which of [tabs.ssh, tabs.local, tabs.wsl, tabs.tmux]) {
      const { ran, items } = searching(which);
      const labels = items.map((item) => item.label);
      expect(labels).toContain('이 폴더에서 찾기…');
      expect(labels.indexOf('이 폴더에서 찾기…')).toBeLessThan(
        labels.includes('여기서 채팅 열기') ? labels.indexOf('여기서 채팅 열기') : labels.length,
      );
      items.find((item) => item.label === '이 폴더에서 찾기…')!.run();
      expect(ran).toEqual(['search /srv/app']);
    }
  });

  it('is not offered for FTP, pods and Telnet, nor without a search tab to open', () => {
    for (const which of [tabs.ftp, tabs.pod, tabs.telnet])
      expect(searching(which).items.map((item) => item.label)).not.toContain('이 폴더에서 찾기…');
    expect(labels(tabs.ssh)).not.toContain('이 폴더에서 찾기…');
  });
});

describe('from a folder to a terminal', () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeSession(status = 'connected', view = {}, localTarget?: FolderTab['localTarget']) {
    const notices: string[] = [];
    const pasted: string[] = [];
    const focus = vi.fn();
    const session = {
      tabId: 't1',
      kind: localTarget ? 'local' : 'ssh',
      localTarget,
      profile: {},
      snapshot: () => ({ status }),
      view: { snapshot: () => view },
      terminal: { paste: (text: string) => void pasted.push(text), focus },
      notice: (message: string) => void notices.push(message),
    } as unknown as TerminalSession;
    return { session, notices, pasted, focus };
  }
  const frames = () => vi.stubGlobal('requestAnimationFrame', (run: () => void) => run());

  it("opens this PC's first shell in a folder for files with no tab", () => {
    const openTab = vi.fn();
    const folders = folderTerminal(vi.fn(), openTab, vi.fn(), [wsl, shell]);
    expect(folders.pc).toBe(shell);
    folders.openOnPc('C:\\work');
    expect(openTab).toHaveBeenCalledWith({ kind: 'local', target: shell }, { folder: 'C:\\work' });
    const none = folderTerminal(vi.fn(), openTab, vi.fn(), [wsl]);
    expect(none.pc).toBeUndefined();
    none.openOnPc('/srv');
    expect(openTab).toHaveBeenCalledTimes(1);
  });

  it('opens the same place again with the folder as its start', () => {
    const openLike = vi.fn();
    const { session } = fakeSession();
    folderTerminal(openLike, vi.fn(), vi.fn(), []).openHere(session, '/srv/app');
    expect(openLike).toHaveBeenCalledWith(session, { folder: '/srv/app' });
  });

  it('shows the tab and types the quoted path with a space and no Enter', () => {
    frames();
    const show = vi.fn();
    const { session, pasted, notices, focus } = fakeSession();
    folderTerminal(vi.fn(), vi.fn(), show, []).insertPath(session, "/srv/my dir/it's");
    expect(show).toHaveBeenCalledWith({ kind: 'session', tabId: 't1' });
    expect(pasted).toEqual(["'/srv/my dir/it'\\''s' "]);
    expect(pasted[0]).not.toMatch(/[\r\n]/);
    expect(notices).toEqual([]);
    expect(focus).toHaveBeenCalled();
  });

  it('writes a WSL path for a Linux shell and a Windows path for its own shell', () => {
    frames();
    const linux = fakeSession('connected', {}, wsl);
    folderTerminal(vi.fn(), vi.fn(), vi.fn(), []).insertPath(linux.session, '/home/me/my dir');
    expect(linux.pasted).toEqual(["'/home/me/my dir' "]);
    // Outside a Mac a local shell that is not `cmd` is PowerShell.
    const windows = fakeSession('connected', {}, { ...shell, id: 'pwsh' });
    folderTerminal(vi.fn(), vi.fn(), vi.fn(), []).insertPath(
      windows.session,
      'C:\\Program Files\\$(x)',
    );
    expect(windows.pasted).toEqual(["'C:\\Program Files\\$(x)' "]);
    const prompt = fakeSession('connected', {}, { ...shell, id: 'cmd' });
    folderTerminal(vi.fn(), vi.fn(), vi.fn(), []).insertPath(
      prompt.session,
      'C:\\Program Files\\app',
    );
    expect(prompt.pasted).toEqual(['"C:\\Program Files\\app" ']);
  });

  it('types nothing into a closed tab or a hidden shell, and says what was not typed', () => {
    for (const { session, pasted, notices } of [
      fakeSession('closed'),
      fakeSession('connected', { kube: true }),
    ]) {
      folderTerminal(vi.fn(), vi.fn(), vi.fn(), []).insertPath(session, '/srv/app');
      expect(pasted).toEqual([]);
      expect(notices).toEqual(['입력하지 않았습니다. 경로: /srv/app']);
    }
  });
});
