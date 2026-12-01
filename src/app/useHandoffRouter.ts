import type { Handoff, HandoffKind, HandoffOf, HandoffPort } from '../lib/handoff';
import { errorText, UserError, type Profile } from '../lib/ipc';
import { terminalWindowLabel } from '../lib/windowLabel';

/** The hooks a handoff ends in. Each kind goes to one of them. */
export type HandoffTargets = {
  profiles: Profile[];
  serviceCheck(handoff: HandoffOf<'serviceCheck'>): void;
  /** Shows a tab of this window. False when it is no longer there. */
  showTab(tab: HandoffOf<'tab'>['tab']): boolean;
  /** Shows the file view of a tab of this session. False when no tab has it. */
  showTransfers(profileId: string): boolean;
  /** Brings an independent window forward. False when it was closed. */
  focusWindow(label: string): Promise<boolean>;
  tunnels(): void;
  update(): void;
  installKey(handoff: HandoffOf<'installKey'>): void;
  portOpenCheck(handoff: HandoffOf<'portOpenCheck'>): void;
  /** Shows the tunnel window on a connected terminal of the session. False when it has none. */
  forwardPort(handoff: HandoffOf<'forwardPort'>): boolean;
  /** Puts the draft in a chat there, asking which one when a chat of that place is open. */
  askAgent(handoff: HandoffOf<'askAgent'>): void;
  /** Opens the search tab on the folder. False when no tab shows those files any more. */
  fileSearch(handoff: HandoffOf<'fileSearch'>): boolean;
};

/** Every kind this window receives. A kind added to `Handoff` without a line here fails to build. */
const routed: Record<HandoffKind, true> = {
  serviceCheck: true,
  tab: true,
  window: true,
  transfers: true,
  tunnels: true,
  update: true,
  installKey: true,
  portOpenCheck: true,
  forwardPort: true,
  askAgent: true,
  fileSearch: true,
};

const windowGone = '그 창은 이미 닫혔습니다.';
const tabGone = '그 탭은 이미 닫혔습니다.';
const noTerminal =
  '이 세션에 연결된 터미널 탭이 없어 포트를 열지 못했습니다. 세션에 연결한 뒤 다시 시도하세요.';
/** Also said by the chat tabs, which the tab menu reaches without this router. */
export const chatGone = '채팅을 열 세션이 삭제되어 에이전트에게 물을 수 없습니다.';
const noTransfers =
  '이 세션의 탭이 열려 있지 않아 전송 목록을 보여 줄 수 없습니다. 다시 연결하면 파일 보기에 나옵니다.';

function focus(to: HandoffTargets, label: string, gone: string, fail: (m: string) => void) {
  void to.focusWindow(label).then(
    (shown) => shown || fail(gone),
    (e: unknown) => fail(errorText(e)),
  );
}

/** Sends one handoff on, or says why it cannot go: a target gone since it was sent is not dropped. */
export function routeHandoff(handoff: Handoff, to: HandoffTargets, fail: (m: string) => void) {
  const saved = (profileId: string) => to.profiles.some((p) => p.id === profileId);
  switch (handoff.kind) {
    case 'serviceCheck':
      if (handoff.profileId !== null && !saved(handoff.profileId))
        throw new UserError('점검할 세션이 삭제되어 서비스 연결을 열지 못했습니다.');
      return to.serviceCheck(handoff);
    case 'tab':
      if (to.showTab(handoff.tab)) return;
      // The tab may have moved to its own window, which is named after the connection.
      if (!handoff.connectionId) throw new UserError(tabGone);
      return focus(to, terminalWindowLabel(handoff.connectionId), tabGone, fail);
    case 'window':
      return focus(to, handoff.label, windowGone, fail);
    case 'transfers':
      if (to.showTransfers(handoff.profileId)) return;
      if (!handoff.connectionId) throw new UserError(noTransfers);
      return focus(to, terminalWindowLabel(handoff.connectionId), noTransfers, fail);
    case 'tunnels':
      return to.tunnels();
    case 'update':
      return to.update();
    case 'installKey':
      if (handoff.profileId !== undefined && !saved(handoff.profileId))
        throw new UserError('키를 등록할 세션이 삭제되었습니다.');
      return to.installKey(handoff);
    case 'portOpenCheck':
      if (handoff.profileId !== null && !saved(handoff.profileId))
        throw new UserError('점검할 세션이 삭제되어 포트 개통을 열지 못했습니다.');
      return to.portOpenCheck(handoff);
    case 'forwardPort':
      if (!saved(handoff.profileId))
        throw new UserError('출발지 세션이 삭제되어 포트를 열지 못했습니다.');
      if (!to.forwardPort(handoff)) throw new UserError(noTerminal);
      return;
    case 'askAgent':
      if (handoff.place.kind === 'ssh' && !saved(handoff.place.profileId))
        throw new UserError(chatGone);
      return to.askAgent(handoff);
    case 'fileSearch':
      if (handoff.source.kind === 'ftp')
        throw new UserError('FTP 연결에서는 찾기를 쓸 수 없습니다.');
      // The content search comes with FX.5; nothing offers it before then.
      if (handoff.mode === 'content') throw new UserError('파일 내용 찾기는 아직 쓸 수 없습니다.');
      if (!to.fileSearch(handoff))
        throw new UserError('그 파일을 보던 탭이 닫혀 찾기를 열지 못했습니다.');
      return;
    default: {
      const unknown: never = handoff;
      throw new UserError(`넘겨받을 수 없는 작업입니다: ${String(unknown)}`);
    }
  }
}

/** The main window's handoff router, given to features through `HandoffContext`. */
export function useHandoffRouter(targets: HandoffTargets, fail: (message: string) => void) {
  return {
    send: (handoff) => {
      try {
        routeHandoff(handoff, targets, fail);
      } catch (e) {
        fail(errorText(e));
      }
    },
    can: (kind) => routed[kind],
  } satisfies HandoffPort;
}
