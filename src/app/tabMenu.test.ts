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
  groupCount: 2,
  zoomed: false,
  otherTabs: 1,
  tabCount: 1,
  narrow: false,
};
const arrangeCommands: string[] = [
  'columns',
  'rows',
  'grid',
  'single',
  'saveWorkspace',
  'openWorkspace',
];
const all = (state: Partial<TabMenuState>) =>
  tabMenuEntries({ ...base, ...state }).map((entry) => entry.command);
/** The menu without the window-wide arrange items, which every kind of tab shares. */
const commands = (state: Partial<TabMenuState>) =>
  all(state).filter((command) => !arrangeCommands.includes(command));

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
      'splitRight',
      'splitDown',
      'zoom',
      'detach',
      'columns',
      'rows',
      'grid',
      'single',
      'saveWorkspace',
      'openWorkspace',
      'disconnect',
      'close',
      'closeOthers',
    ]);
    expect(entries.filter((e) => e.separated).map((e) => e.command)).toEqual([
      'splitRight',
      'columns',
      'disconnect',
    ]);
  });
  it('hides terminal-only items on an FTP tab', () => {
    expect(commands({ capabilities: capabilities(ftp), review: null })).toEqual([
      'zoom',
      'disconnect',
      'close',
      'closeOthers',
    ]);
  });
  it('keeps search but not logs, guides or splitting on a pod tab', () => {
    expect(commands({ capabilities: capabilities(pod), review: null })).toEqual([
      'search',
      'zoom',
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
  it('gives games only layout and closing', () => {
    expect(commands({ capabilities: null, connection: null, review: null })).toEqual([
      'zoom',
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
    const entries = tabMenuEntries({ ...base, groupCount: 1, otherTabs: 0, narrow: true });
    const disabled = entries.filter((e) => e.disabled).map((e) => e.command);
    expect(disabled).toEqual(['splitRight', 'splitDown', 'zoom', 'closeOthers']);
  });
  it('lays out every tab at once with two tabs or a split to gather', () => {
    const entries = tabMenuEntries({ ...base, tabCount: 3 });
    const arrange = entries.filter((e) => arrangeCommands.includes(e.command));
    expect(arrange.map((e) => e.label)).toEqual([
      '모든 탭 좌우',
      '모든 탭 상하',
      '모든 탭 2 × 2',
      '모든 탭 하나로',
      '작업 공간으로 저장…',
      '작업 공간 열기…',
    ]);
    expect(arrange[0].separated).toBe(true);
    expect(all({ tabCount: 3, narrow: true })).not.toContain('columns');
    expect(all({ tabCount: 1, groupCount: 1 })).not.toContain('columns');
    // One tab left in a split can still be gathered into one group.
    expect(all({ tabCount: 1, groupCount: 2 })).toContain('single');
    expect(tabMenuEntries({ ...base, tabCount: 2, groupCount: 1 }).at(-6)?.disabled).toBe(true);
  });
  it('offers saving and opening a named workspace with one tab and in a narrow window too', () => {
    for (const state of [
      { tabCount: 1, groupCount: 1 },
      { tabCount: 3, narrow: true },
    ]) {
      const entries = tabMenuEntries({ ...base, ...state });
      const named = entries.filter((e) => e.command.endsWith('Workspace'));
      expect(named.map((e) => [e.command, e.label, !!e.separated])).toEqual([
        ['saveWorkspace', '작업 공간으로 저장…', true],
        ['openWorkspace', '작업 공간 열기…', false],
      ]);
    }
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
    const labels = tabMenuEntries({ ...base, zoomed: true, recording: true }).map((e) => e.label);
    expect(labels).toContain('분할 복원');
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
