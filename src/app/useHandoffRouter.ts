import type { Handoff, HandoffKind, HandoffOf, HandoffPort } from '../lib/handoff';
import { tr } from '../lib/i18n';
import { errorText, UserError, type Profile } from '../lib/ipc';
import { terminalWindowLabel } from '../lib/windowLabel';

/** The hooks a handoff ends in. Each kind goes to one of them. */
export type HandoffTargets = {
  profiles: Profile[];
  apiRequest(handoff: HandoffOf<'apiRequest'>): void;
  serviceCheck(handoff: HandoffOf<'serviceCheck'>): void;
  /** Shows a tab of this window. False when it is no longer there. */
  showTab(tab: HandoffOf<'tab'>['tab']): boolean;
  /** Shows the file view of a tab of this session. False when no tab has it. */
  showTransfers(profileId: string): boolean;
  /** Brings an independent window forward. False when it was closed. */
  focusWindow(label: string): Promise<boolean>;
  tunnels(): void;
  update(): void;
  agentMonitor(): void;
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
  apiRequest: true,
  serviceCheck: true,
  tab: true,
  window: true,
  transfers: true,
  tunnels: true,
  update: true,
  agentMonitor: true,
  installKey: true,
  portOpenCheck: true,
  forwardPort: true,
  askAgent: true,
  fileSearch: true,
};

/** Also said by the chat tabs, which the tab menu reaches without this router. */
export const chatGone = () => tr('app.useHandoffRouter.chatGone');

function focus(to: HandoffTargets, label: string, gone: string, fail: (m: string) => void) {
  void to.focusWindow(label).then(
    (shown) => shown || fail(gone),
    (e: unknown) => fail(errorText(e)),
  );
}

/** Sends one handoff on, or says why it cannot go: a target gone since it was sent is not dropped. */
export function routeHandoff(handoff: Handoff, to: HandoffTargets, fail: (m: string) => void) {
  const saved = (profileId: string) => to.profiles.some((p) => p.id === profileId);
  const tabGone = tr('app.useHandoffRouter.tabGone');
  const noTransfers = tr('app.useHandoffRouter.noTransfers');
  switch (handoff.kind) {
    case 'apiRequest':
      if (handoff.profileId !== null && !saved(handoff.profileId))
        throw new UserError(tr('api.originGone'));
      return to.apiRequest(handoff);
    case 'serviceCheck':
      if (handoff.profileId !== null && !saved(handoff.profileId))
        throw new UserError(tr('app.useHandoffRouter.serviceCheckGone'));
      return to.serviceCheck(handoff);
    case 'tab':
      if (to.showTab(handoff.tab)) return;
      // The tab may have moved to its own window, which is named after the connection.
      if (!handoff.connectionId) throw new UserError(tabGone);
      return focus(to, terminalWindowLabel(handoff.connectionId), tabGone, fail);
    case 'window':
      return focus(to, handoff.label, tr('app.useHandoffRouter.windowGone'), fail);
    case 'transfers':
      if (to.showTransfers(handoff.profileId)) return;
      if (!handoff.connectionId) throw new UserError(noTransfers);
      return focus(to, terminalWindowLabel(handoff.connectionId), noTransfers, fail);
    case 'tunnels':
      return to.tunnels();
    case 'update':
      return to.update();
    case 'agentMonitor':
      return to.agentMonitor();
    case 'installKey':
      if (handoff.profileId !== undefined && !saved(handoff.profileId))
        throw new UserError(tr('app.useHandoffRouter.installKeyGone'));
      return to.installKey(handoff);
    case 'portOpenCheck':
      if (handoff.profileId !== null && !saved(handoff.profileId))
        throw new UserError(tr('app.useHandoffRouter.portOpenGone'));
      return to.portOpenCheck(handoff);
    case 'forwardPort':
      if (!saved(handoff.profileId))
        throw new UserError(tr('app.useHandoffRouter.forwardPortGone'));
      if (!to.forwardPort(handoff)) throw new UserError(tr('app.useHandoffRouter.noTerminal'));
      return;
    case 'askAgent':
      if (handoff.place.kind === 'ssh' && !saved(handoff.place.profileId))
        throw new UserError(chatGone());
      return to.askAgent(handoff);
    case 'fileSearch':
      if (handoff.source.kind === 'ftp') throw new UserError(tr('app.useHandoffRouter.ftpSearch'));
      if (!to.fileSearch(handoff)) throw new UserError(tr('app.useHandoffRouter.searchTabGone'));
      return;
    default: {
      const unknown: never = handoff;
      throw new UserError(tr('app.useHandoffRouter.unknown', { kind: String(unknown) }));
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
