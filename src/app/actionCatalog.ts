import { games, type GameId } from '../features/games/catalog';
import { capabilities } from '../features/terminal/sessionKind';
import type { TerminalSession } from '../features/terminal/session';
import { networkTools, toolActions, type NetworkToolId } from '../features/tools/catalog';
import type { HandoffOf } from '../lib/handoff';
import { isMac, modKey } from '../lib/platform';
import type { AppShortcut } from './appShortcuts';
import { folderEntries, goToPathEntry, searchEntries } from './fileActions';
import type { FolderTerminal } from './folderActions';
import type { SidebarView } from './SidebarTabs';
import type { Beside, Workspace } from './useWorkspaceLayout';
import { allTabs, type Preset, type Side } from './workspaceLayout';

export type ActionGroup = '연결' | '탭' | '보기' | '도구' | '설정' | '채팅' | '게임';

/**
 * A physical key with Ctrl, or Command on a Mac, so typing in a shell never hits one. `plain` keys
 * take no modifier and match whatever modifiers are held, as F11 always has.
 */
export type KeyBinding = { code: string; shift?: boolean; alt?: boolean; plain?: boolean };

/** What an action can reach: the handles `App` holds, narrowed to what the actions use. */
export type ActionContext = {
  narrow: boolean;
  /** The focused terminal tab. */
  selected: TerminalSession | undefined;
  workspace: Pick<
    Workspace,
    'moveFocus' | 'toggleZoom' | 'groupCount' | 'focusedGroup' | 'layout' | 'preset' | 'open'
  >;
  fullscreen: { toggle(): void };
  sidebar: { toggle(): void; show(view: SidebarView, focusSearch?: boolean): void };
  reviews: { open(session: TerminalSession): void };
  /** Opens the server management tab of a connected SSH terminal (SM.1). */
  servers: { open(session: TerminalSession): void };
  chats: { toggleLauncher(): void };
  input: { shortcut(): void };
  agents: { next(): void };
  split(session: TerminalSession, beside: Beside): void;
  folders: FolderTerminal;
  /** After the arrange items, which leave focus where the menu or the palette was. */
  arranged(): void;
  tool(id: NetworkToolId): void;
  /** Opens the search tab on a folder (FX.4). */
  search(place: HandoffOf<'fileSearch'>): void;
  game(id: GameId): void;
  open: Record<
    | 'local'
    | 'newConnection'
    | 'settings'
    | 'commands'
    | 'tunnels'
    | 'help'
    | 'palette'
    | 'sshKey'
    | 'editor'
    | 'activity',
    () => void
  >;
};

export type ActionEntry = {
  id: string;
  /** The same words in the shortcut list and, later, the command palette. */
  title: string;
  group: ActionGroup;
  /** The shortcut this entry answers, for the code that names one (`keepsShortcut`, buttons). */
  shortcut?: AppShortcut;
  keys?: KeyBinding;
  /** Why the action does nothing right now, or null when it can run. */
  blocked?(context: ActionContext): string | null;
  run(context: ActionContext): void;
};

const pickTerminal = '터미널 탭을 선택하세요.';

/** Ctrl/Cmd+Alt with an arrow moves between panes; Ctrl+Alt+Shift stays with the terminal. */
const focusEntry = <N extends string>(name: N, side: Side, label: string, code: string) =>
  ({
    id: `view.focus${name}` as const,
    title: `${label} 칸으로 포커스 이동`,
    group: '보기',
    shortcut: { name: 'moveFocus', side },
    keys: { code, alt: true },
    run: (c) => c.workspace.moveFocus(side),
  }) satisfies ActionEntry;

const toolTitle = (id: (typeof toolActions)[number]['id']) =>
  toolActions.find((tool) => tool.id === id)!.title;

const networkEntry = ({ id, title }: (typeof networkTools)[number]) =>
  ({
    id: `tool.${id}` as const,
    title,
    group: '도구',
    run: (c) => c.tool(id),
  }) satisfies ActionEntry;

const gameEntry = ({ id, title }: (typeof games)[number]) =>
  ({
    id: `game.${id}` as const,
    title,
    group: '게임',
    run: (c) => c.game(id),
  }) satisfies ActionEntry;

/** The tab menu's arrange items: every tab in the window at once. */
const arrangeEntry = (preset: Preset, title: string) =>
  ({
    id: `layout.${preset}` as const,
    title,
    group: '탭',
    blocked: (c) =>
      c.narrow
        ? '창이 좁아 나눌 수 없습니다.'
        : preset === 'single' && c.workspace.groupCount < 2
          ? '나뉜 칸이 없습니다.'
          : allTabs(c.workspace.layout.root).length < 2 && c.workspace.groupCount < 2
            ? '탭이 둘 이상 있어야 배치할 수 있습니다.'
            : null,
    run: (c) => {
      c.workspace.preset(preset);
      c.arranged();
    },
  }) satisfies ActionEntry;

/** Every app action, declared once. Keys, the shortcut list and the buttons' hints come from here. */
export const actionCatalog = [
  {
    id: 'connection.new',
    title: '새 연결',
    group: '연결',
    shortcut: { name: 'newConnection' },
    keys: { code: 'KeyN', shift: true },
    run: (c) => c.open.newConnection(),
  },
  {
    id: 'terminal.local',
    title: '로컬 터미널',
    group: '연결',
    shortcut: { name: 'local' },
    keys: { code: 'KeyL', shift: true },
    run: (c) => c.open.local(),
  },
  {
    id: 'tool.commands',
    title: '명령 (스니펫·기본 명령)',
    group: '도구',
    shortcut: { name: 'commands' },
    keys: { code: 'KeyS', shift: true },
    run: (c) => c.open.commands(),
  },
  {
    id: 'tool.tunnels',
    title: '터널',
    group: '도구',
    shortcut: { name: 'tunnels' },
    keys: { code: 'KeyU', shift: true },
    run: (c) => c.open.tunnels(),
  },
  {
    id: 'app.settings',
    title: '설정',
    group: '설정',
    shortcut: { name: 'settings' },
    // Ctrl+, sends no control character, and Command+, opens settings in every Mac app.
    keys: { code: 'Comma' },
    run: (c) => c.open.settings(),
  },
  {
    id: 'app.help',
    title: '키보드 단축키',
    group: '설정',
    shortcut: { name: 'help' },
    // Ctrl+? as most apps write it. F1 stays with the terminal, where programs such as mc use it.
    keys: { code: 'Slash', shift: true },
    run: (c) => c.open.help(),
  },
  {
    id: 'view.sidebar',
    title: '사이드바 접기 / 펼치기',
    group: '보기',
    shortcut: { name: 'sidebar' },
    keys: { code: 'KeyB', shift: true },
    run: (c) => c.sidebar.toggle(),
  },
  {
    id: 'connection.search',
    title: '연결 검색',
    group: '연결',
    shortcut: { name: 'sessionSearch' },
    keys: { code: 'KeyO', shift: true },
    run: (c) => c.sidebar.show('connections', true),
  },
  {
    id: 'view.files',
    title: '파일',
    group: '보기',
    shortcut: { name: 'files' },
    keys: { code: 'KeyE', shift: true },
    run: (c) => c.sidebar.show('files'),
  },
  {
    id: 'terminal.search',
    title: '터미널 검색',
    group: '탭',
    shortcut: { name: 'terminalSearch' },
    keys: { code: 'KeyF', shift: true },
    blocked: (c) => (c.selected && capabilities(c.selected).terminal ? null : pickTerminal),
    run: (c) => c.selected?.view.set({ search: true }),
  },
  {
    id: 'view.fullscreen',
    title: '전체화면 / 종료',
    group: '보기',
    shortcut: { name: 'fullscreen' },
    keys: { code: 'F11', plain: true },
    run: (c) => c.fullscreen.toggle(),
  },
  {
    id: 'view.zoom',
    title: '선택 터미널 확대 / 분할 복원',
    group: '보기',
    shortcut: { name: 'zoom' },
    keys: { code: 'Enter', shift: true },
    blocked: (c) => (c.workspace.groupCount > 1 ? null : '나뉜 칸이 없습니다.'),
    run: (c) => c.workspace.toggleZoom(),
  },
  focusEntry('Left', 'left', '왼쪽', 'ArrowLeft'),
  focusEntry('Right', 'right', '오른쪽', 'ArrowRight'),
  focusEntry('Up', 'top', '위쪽', 'ArrowUp'),
  focusEntry('Down', 'bottom', '아래쪽', 'ArrowDown'),
  {
    id: 'tab.splitRight',
    title: '같은 연결로 오른쪽에 분할',
    group: '탭',
    shortcut: { name: 'splitRight' },
    keys: { code: 'Backslash', shift: true },
    blocked: (c) =>
      !c.selected || !capabilities(c.selected).split
        ? '분할할 수 있는 터미널 탭을 선택하세요.'
        : c.narrow
          ? '창이 좁아 나눌 수 없습니다.'
          : null,
    // Like the tab menu: the same target again, as a new connection and a new shell.
    run: (c) =>
      c.selected && c.split(c.selected, { groupId: c.workspace.focusedGroup.id, side: 'right' }),
  },
  {
    id: 'tab.server',
    title: '서버 관리 (SSH 탭)',
    group: '탭',
    shortcut: { name: 'server' },
    keys: { code: 'KeyJ', shift: true },
    blocked: (c) =>
      c.selected?.kind === 'ssh' && c.selected.snapshot().status === 'connected'
        ? null
        : '연결된 SSH 탭을 선택하세요.',
    run: (c) => c.selected && c.servers.open(c.selected),
  },
  {
    id: 'tab.review',
    title: '변경 검토 (SSH 탭)',
    group: '탭',
    shortcut: { name: 'review' },
    keys: { code: 'KeyG', shift: true },
    blocked: (c) => (c.selected ? null : pickTerminal),
    run: (c) => c.selected && c.reviews.open(c.selected),
  },
  {
    id: 'terminal.inputScope',
    title: '동시 입력 중지 / 입력 받을 창 선택',
    group: '탭',
    shortcut: { name: 'inputScope' },
    keys: { code: 'KeyM', shift: true },
    run: (c) => c.input.shortcut(),
  },
  {
    id: 'chat.nextAgent',
    title: '다음 입력 대기 탭으로 이동',
    group: '채팅',
    shortcut: { name: 'nextAgent' },
    // Ctrl+> as "next". No control character or common program binding uses Ctrl+Shift+period.
    keys: { code: 'Period', shift: true },
    run: (c) => c.agents.next(),
  },
  {
    id: 'chat.open',
    title: '에이전트 채팅 (새 채팅 · 위치 · 열린 채팅)',
    group: '채팅',
    shortcut: { name: 'chat' },
    // A for agent. L, which editors use for chat, already opens a local terminal here.
    keys: { code: 'KeyA', shift: true },
    run: (c) => c.chats.toggleLauncher(),
  },
  {
    id: 'app.palette',
    title: '명령 팔레트',
    group: '보기',
    shortcut: { name: 'palette' },
    // P as in editors. xterm.js sends nothing for Ctrl+Shift+P, and the editor tabs use F1.
    keys: { code: 'KeyP', shift: true },
    run: (c) => c.open.palette(),
  },
  // No keys below: the tools menu, the tab menu and the palette run these.
  { id: 'view.activity', title: '활동 보기', group: '보기', run: (c) => c.open.activity() },
  goToPathEntry,
  ...folderEntries,
  ...searchEntries,
  { id: 'tool.sshKey', title: toolTitle('sshKey'), group: '도구', run: (c) => c.open.sshKey() },
  { id: 'tool.editor', title: toolTitle('editor'), group: '도구', run: (c) => c.open.editor() },
  ...networkTools.map(networkEntry),
  arrangeEntry('columns', '모든 탭 좌우'),
  arrangeEntry('rows', '모든 탭 상하'),
  arrangeEntry('grid', '모든 탭 2 × 2'),
  arrangeEntry('single', '모든 탭 하나로'),
  ...games.map(gameEntry),
] as const satisfies readonly ActionEntry[];

export type ActionId = (typeof actionCatalog)[number]['id'];
export const actionEntries: readonly ActionEntry[] = actionCatalog;
const entries = actionEntries;

export const sameShortcut = (a: AppShortcut, b: AppShortcut) =>
  a.name === b.name && (a.name !== 'moveFocus' || b.name !== 'moveFocus' || a.side === b.side);

export const actionFor = (shortcut: AppShortcut) =>
  entries.find((entry) => entry.shortcut && sameShortcut(entry.shortcut, shortcut));

type Keys = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

export const pressed = (keys: KeyBinding, e: Keys) =>
  e.code === keys.code &&
  (keys.plain ||
    ((e.ctrlKey || e.metaKey) && e.shiftKey === !!keys.shift && e.altKey === !!keys.alt));

const keyNames: Record<string, string> = {
  Comma: ',',
  Slash: '/',
  Period: '.',
  Backslash: '\\',
};

/** How this system writes a binding: Ctrl+Shift+N, or ⌘⇧N on a Mac. */
export function keyLabel(keys: KeyBinding) {
  if (keys.plain) return keys.code;
  const name = keyNames[keys.code] ?? keys.code.replace(/^Key/, '');
  return modKey(`${keys.alt ? 'Alt+' : ''}${keys.shift ? 'Shift+' : ''}${name}`);
}

/** The words of one action, where a menu lists it beside other things. */
export const titleOf = (id: ActionId) => entries.find((entry) => entry.id === id)!.title;

/** The key of one action, for the hint beside a button or a menu item. */
export function shortcutOf(id: ActionId) {
  const keys = entries.find((entry) => entry.id === id)?.keys;
  return keys ? keyLabel(keys) : '';
}

/** One line of the shortcut list: an action, or a key the focused content handles itself. */
export type ShortcutRow = { title: string; keys: string; actions: readonly ActionId[] };

const focusIds = ['view.focusLeft', 'view.focusRight', 'view.focusUp', 'view.focusDown'] as const;
const owned = (title: string, keys: string): ShortcutRow => ({ title, keys, actions: [] });
const row = (id: ActionId): ShortcutRow => ({
  title: titleOf(id),
  keys: shortcutOf(id),
  actions: [id],
});

/** The keyboard shortcut list, in the order it is read. */
export function shortcutRows(): ShortcutRow[] {
  return [
    ...(
      [
        'connection.new',
        'terminal.local',
        'tool.commands',
        'tool.tunnels',
        'app.settings',
        'app.help',
        'app.palette',
        'view.sidebar',
        'connection.search',
        'view.files',
        'terminal.search',
      ] as const
    ).map(row),
    owned('파일 저장 / 다른 이름으로 저장 (파일 탭)', `${modKey('S')} / ${modKey('Shift+S')}`),
    ...(['view.fullscreen', 'view.zoom'] as const).map(row),
    { title: '칸 사이 포커스 이동', keys: `${modKey('Alt')} + 방향키`, actions: focusIds },
    ...(
      [
        'tab.splitRight',
        'tab.server',
        'tab.review',
        'terminal.inputScope',
        'chat.nextAgent',
        'chat.open',
      ] as const
    ).map(row),
    owned('탭 이동 (탭에 포커스)', '← / → · Home / End'),
    owned('탭 메뉴 · 모든 탭 배치 (탭에 포커스)', 'Shift+F10 · 메뉴 키 · 우클릭'),
    owned('네트워크 도구 결과 행 메뉴 (행에 포커스)', 'Shift+F10 · 메뉴 키 · 우클릭'),
    owned('터미널 복사 / 붙여넣기', `${modKey('Shift+C')} / V · Shift+Insert`),
    owned('터미널 글꼴 크기', `${isMac ? '⌘' : 'Ctrl'} + 스크롤`),
    owned('터미널 이전 / 다음 프롬프트로 이동', `${modKey('Shift+↑')} / ↓`),
    owned('TUI 마우스 모드에서 선택 / 붙여넣기', 'Shift + 드래그 / 우클릭'),
    owned('메뉴 / 대화상자 닫기', 'Esc'),
    ...(isMac ? [owned('탭 닫기 · 탭이 없으면 창 닫기', '⌘W')] : []),
  ];
}
