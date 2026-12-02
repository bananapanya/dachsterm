import { kubeDisplay } from '../features/kube/kubeModel';
import type { TerminalSession } from '../features/terminal/session';
import type { HandoffOf } from '../lib/handoff';
import type { Profile } from '../lib/ipc';
import type { PaletteItem } from './paletteSearch';
import type { ServerScope } from './serverScope';
import { reviewable } from './useReviewTabs';

/** The screens the server items open. None of them runs anything on the server by itself. */
export type ServerLinks = {
  /** Whether the terminal is the focused tab. */
  focused(terminal: TerminalSession): boolean;
  /** Brings the terminal's tab to the front. */
  showTab(terminal: TerminalSession): void;
  /** The sidebar's file view, which shows the tab it follows. */
  showFiles(): void;
  search(place: HandoffOf<'fileSearch'>): void;
  /** The dialog that asks for a folder and an agent before a chat opens. */
  chat(profile: Profile, folder?: string): void;
  review(terminal: TerminalSession): void;
  /** The server port window, which opens a port only when its button is pressed. */
  forwardPort(terminal: TerminalSession): void;
  /** The port check with the server as its target, checked from this PC. */
  portOpen(host: string): void;
};

const noTerminal = '이 서버에 연결한 터미널 탭이 없습니다.';
const disconnected = '연결이 끊겼습니다. 다시 연결한 뒤 실행하세요.';
const noFolder = '셸의 현재 폴더를 아직 모릅니다. 프롬프트가 나온 뒤 다시 실행하세요.';
const noFileFolder = '파일 보기에서 폴더를 연 뒤 다시 실행하세요.';
const showingKube = '이미 쿠버네티스 화면을 보고 있습니다.';

const connected = (t: TerminalSession) => t.snapshot().status === 'connected';
/** Why an item that works over the terminal's connection cannot run now. */
const live = (t: TerminalSession | undefined) =>
  !t ? noTerminal : connected(t) ? null : disconnected;

/** The palette's heading over the server items. */
export const serverHeading = (scope: ServerScope) => `이 서버 · ${scope.profile.name}`;

/**
 * "What can be done on this server" (IX.8): the same screens the sidebar, the tab menu and the
 * connection tree open, for the server of the focused tab. They fill a screen and run nothing.
 */
export function serverItems(scope: ServerScope, links: ServerLinks): PaletteItem[] {
  const { profile, terminal: t } = scope;
  const item = (
    name: string,
    title: string,
    blocked: string | null,
    run: () => void,
  ): PaletteItem => ({
    id: `server:${name}`,
    title,
    group: '서버',
    heading: serverHeading(scope),
    blocked,
    run,
  });
  const root = t?.fileLocation();
  const kubeShown =
    !!t &&
    links.focused(t) &&
    kubeDisplay({
      workspace: t.profile.workspace,
      opened: t.view.snapshot().kube,
      onTerminal: t.view.snapshot().kubeTerminal,
      connected: connected(t),
    }) === 'workspace';
  return [
    item('files', '파일 보기', t ? null : noTerminal, () => {
      // A chat has no files of its own: its server's terminal comes to the front first.
      if (t && !scope.followed) links.showTab(t);
      links.showFiles();
    }),
    item('search', '파일 이름으로 찾기…', !t ? noTerminal : root ? null : noFileFolder, () => {
      if (t && root)
        links.search({
          kind: 'fileSearch',
          source: { kind: 'ssh', connectionId: t.connectionId },
          root,
          mode: 'name',
        });
    }),
    item('chat', '채팅으로 열기…', null, () =>
      links.chat(profile, t?.snapshot().directory ?? undefined),
    ),
    item(
      'review',
      '변경 검토',
      live(t) ?? (t && !reviewable(t) ? noFolder : null),
      () => t && links.review(t),
    ),
    item('forwardPort', '서버 포트 열기…', live(t), () => t && links.forwardPort(t)),
    item('portOpen', '포트 개통 확인…', null, () => links.portOpen(profile.host)),
    item('kube', '쿠버네티스 화면 열기', live(t) ?? (kubeShown ? showingKube : null), () => {
      if (!t) return;
      links.showTab(t);
      t.view.set({ kube: true, kubeTerminal: false });
    }),
  ];
}
