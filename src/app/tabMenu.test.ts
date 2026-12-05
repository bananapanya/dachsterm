import { describe, expect, it } from 'vitest';
import { capabilities } from '../features/terminal/sessionKind';
import { tabMenuEntries, type TabMenuState } from './tabMenu';

const ssh = { kind: 'ssh' as const };
const ftp = { kind: 'ftp' as const };
const local = { kind: 'local' as const };
const pod = { kind: 'pod' as const };
const base: TabMenuState = {
  capabilities: capabilities(ssh),
  review: true,
  connection: 'live',
  recording: false,
  agents: true,
  otherTabs: 1,
  narrow: false,
};
const commands = (state: Partial<TabMenuState>) =>
  tabMenuEntries({ ...base, ...state }).map((entry) => entry.command);

describe('capabilities', () => {
  it('lets only SSH leave the window or report server load', () => {
    expect([ssh, ftp, local, pod].map((s) => capabilities(s).detach)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect([ssh, ftp, local, pod].map((s) => capabilities(s).monitor)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});

describe('tabMenuEntries', () => {
  it('offers the full menu on a live SSH tab, grouped by separators', () => {
    const entries = tabMenuEntries(base);
    expect(entries.map((e) => e.command)).toEqual([
      'search',
      'log',
      'guide',
      'review',
      'newHere',
      'splitRight',
      'claude',
      'codex',
      'detach',
      'disconnect',
      'close',
      'closeOthers',
    ]);
    expect(entries.filter((e) => e.separated).map((e) => e.command)).toEqual([
      'newHere',
      'disconnect',
    ]);
  });
  it('opens the same target in the same folder, and starts an agent there', () => {
    const labels = tabMenuEntries(base)
      .filter((e) => ['newHere', 'splitRight', 'claude', 'codex'].includes(e.command))
      .map((e) => e.label);
    expect(labels).toEqual([
      '같은 경로에 새 탭',
      '같은 경로로 오른쪽에 분할',
      '같은 경로에서 Claude Code…',
      '같은 경로에서 Codex…',
    ]);
    // A telnet tab opens again but runs no agent; a serial line opens nothing again.
    const telnet = commands({ capabilities: capabilities({ kind: 'telnet' }), agents: false });
    expect(telnet).toContain('newHere');
    expect(telnet).not.toContain('claude');
    expect(commands({ capabilities: capabilities({ kind: 'serial' }) })).not.toContain('claude');
  });
  it("sets up the agent status hooks of a connected tab's machine (AW.1)", () => {
    const entries = tabMenuEntries({ ...base, agentHooks: true });
    const at = entries.findIndex((e) => e.command === 'agentHooks');
    expect(entries[at - 1].command).toBe('codex');
    expect(entries[at].label).toBe('에이전트 상태 표시 설정…');
    expect(commands({})).not.toContain('agentHooks');
  });
  it('leaves the window-wide layout, zoom and named workspaces to the palette', () => {
    const list = commands({});
    for (const gone of ['splitDown', 'zoom', 'columns', 'single', 'saveWorkspace'])
      expect(list).not.toContain(gone);
  });
  it('hides terminal-only items on an FTP tab', () => {
    expect(commands({ capabilities: capabilities(ftp), review: null })).toEqual([
      'disconnect',
      'close',
      'closeOthers',
    ]);
  });
  it('keeps search but not logs, guides or splitting on a pod tab', () => {
    expect(commands({ capabilities: capabilities(pod), review: null })).toEqual([
      'search',
      'disconnect',
      'close',
      'closeOthers',
    ]);
  });
  it('lets a local terminal split but not detach', () => {
    const list = commands({ capabilities: capabilities(local), review: null });
    expect(list).toContain('splitRight');
    expect(list).not.toContain('detach');
  });
  it('offers reconnect after the connection ends and cannot detach it', () => {
    const entries = tabMenuEntries({ ...base, connection: 'ended' });
    expect(entries.map((e) => e.command)).toContain('reconnect');
    expect(entries.map((e) => e.command)).not.toContain('disconnect');
    expect(entries.find((e) => e.command === 'detach')?.disabled).toBe(true);
  });
  it('offers a file tab its Git history after reloading, only where it has one', () => {
    const file = { capabilities: null, connection: null, review: null, reload: true } as const;
    expect(commands({ ...file, history: true })).toEqual([
      'reload',
      'fileHistory',
      'close',
      'closeOthers',
    ]);
    expect(commands({ ...file, history: false })).not.toContain('fileHistory');
    const item = tabMenuEntries({ ...base, ...file, history: true })[1];
    expect(item?.label).toBe('파일 기록');
  });
  it('gives games only closing', () => {
    expect(commands({ capabilities: null, connection: null, review: null })).toEqual([
      'close',
      'closeOthers',
    ]);
  });
  it('opens the Kubernetes workspace from a terminal session, and keeps detach away from it', () => {
    const opened = tabMenuEntries({ ...base, kube: 'open' });
    expect(opened.find((e) => e.command === 'kube')?.label).toBe('쿠버네티스 화면 열기');
    expect(opened.find((e) => e.command === 'detach')?.disabled).toBe(false);
    const open = tabMenuEntries({ ...base, kube: 'close' });
    expect(open.find((e) => e.command === 'kube')?.label).toBe('쿠버네티스 화면 닫기');
    expect(open.find((e) => e.command === 'detach')?.disabled).toBe(true);
    const fixed = tabMenuEntries({ ...base, kube: 'fixed' });
    expect(fixed.some((e) => e.command === 'kube')).toBe(false);
    expect(fixed.find((e) => e.command === 'detach')?.disabled).toBe(true);
  });

  it('cannot open the Kubernetes workspace on an ended connection', () => {
    const entries = tabMenuEntries({ ...base, kube: 'open', connection: 'ended' });
    expect(entries.find((e) => e.command === 'kube')?.disabled).toBe(true);
  });

  it('turns highlight rules off or on for one terminal tab, only when rules exist', () => {
    const label = (state: Partial<TabMenuState>) =>
      tabMenuEntries({ ...base, ...state }).find((e) => e.command === 'highlight')?.label;
    expect(label({ highlight: true })).toBe('이 탭에서 하이라이트 끄기');
    expect(label({ highlight: false })).toBe('이 탭에서 하이라이트 켜기');
    expect(label({ highlight: null })).toBeUndefined();
    expect(label({ highlight: true, capabilities: capabilities(ftp) })).toBeUndefined();
  });

  it('sends a Break only from a serial tab with a live line', () => {
    const serial = capabilities({ kind: 'serial' });
    const entry = (connection: TabMenuState['connection']) =>
      tabMenuEntries({ ...base, capabilities: serial, connection }).find(
        (e) => e.command === 'sendBreak',
      );
    expect(entry('live')).toMatchObject({ label: 'Break 보내기', disabled: false });
    expect(entry('ended')?.disabled).toBe(true);
    expect(commands({ capabilities: serial })).not.toContain('splitRight');
    expect(commands({})).not.toContain('sendBreak');
  });

  it('disables what cannot apply', () => {
    const entries = tabMenuEntries({ ...base, otherTabs: 0, narrow: true });
    const disabled = entries.filter((e) => e.disabled).map((e) => e.command);
    // A narrow window shows one group: a new tab and an agent still open, as tabs there.
    expect(disabled).toEqual(['splitRight', 'closeOthers']);
  });
  it('offers the change review on SSH tabs, disabled until the shell folder is known', () => {
    const entry = (review: boolean | null) =>
      tabMenuEntries({ ...base, review }).find((e) => e.command === 'review');
    expect(entry(true)).toMatchObject({ label: '변경 검토', disabled: false });
    expect(entry(false)?.disabled).toBe(true);
    expect(entry(null)).toBeUndefined();
  });
  it('puts a terminal selection in a chat where one can open, once text is selected', () => {
    expect(commands({})).not.toContain('askSelection');
    const offered = tabMenuEntries({ ...base, selection: false });
    expect(offered.find((e) => e.command === 'askSelection')).toMatchObject({
      label: '선택 영역을 채팅에 넣기',
      disabled: true,
    });
    expect(commands({ selection: true }).slice(0, 2)).toEqual(['search', 'askSelection']);
  });

  it('names the state it is in', () => {
    const labels = tabMenuEntries({ ...base, recording: true }).map((e) => e.label);
    expect(labels).toContain('세션 기록 · 기록 중…');
  });

  it('offers a server chat to a terminal between turns only', () => {
    const chat = { capabilities: null, review: null, connection: null, chat: true } as const;
    expect(commands(chat)).not.toContain('chatTerminal');
    const between = tabMenuEntries({ ...base, ...chat, chatTerminal: true });
    expect(between.find((e) => e.command === 'chatTerminal')?.disabled).toBe(false);
    const working = tabMenuEntries({ ...base, ...chat, chatTerminal: false });
    expect(working.find((e) => e.command === 'chatTerminal')?.disabled).toBe(true);
  });

  it('moves a running chat to a window of its own', () => {
    const chat = { capabilities: null, review: null, connection: null, chat: true } as const;
    expect(commands(chat)).not.toContain('chatWindow');
    const running = tabMenuEntries({ ...base, ...chat, chatWindow: true });
    expect(running.find((e) => e.command === 'chatWindow')).toMatchObject({
      label: '새 창으로 분리',
      disabled: false,
    });
    const starting = tabMenuEntries({ ...base, ...chat, chatWindow: false });
    expect(starting.find((e) => e.command === 'chatWindow')?.disabled).toBe(true);
  });
});
