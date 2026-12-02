import { kubeDisplay } from '../features/kube/kubeModel';
import type { TerminalSession } from '../features/terminal/session';
import type { HandoffOf } from '../lib/handoff';
import { tr, type MessageKey } from '../lib/i18n';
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

const noTerminal = () => tr('app.serverItems.noTerminal');

const connected = (t: TerminalSession) => t.snapshot().status === 'connected';
/** Why an item that works over the terminal's connection cannot run now. */
const live = (t: TerminalSession | undefined) =>
  !t ? noTerminal() : connected(t) ? null : tr('app.serverItems.disconnected');

/** The palette's heading over the server items. */
export const serverHeading = (scope: ServerScope) =>
  tr('app.serverItems.heading', { name: scope.profile.name });

/**
 * "What can be done on this server" (IX.8): the same screens the sidebar, the tab menu and the
 * connection tree open, for the server of the focused tab. They fill a screen and run nothing.
 */
export function serverItems(scope: ServerScope, links: ServerLinks): PaletteItem[] {
  const { profile, terminal: t } = scope;
  const item = (
    name: string,
    title: MessageKey,
    blocked: string | null,
    run: () => void,
  ): PaletteItem => ({
    id: `server:${name}`,
    title: tr(title),
    group: 'server',
    heading: serverHeading(scope),
    blocked,
    run,
  });
  const root = t?.fileLocation();
  const noRoot = !t ? noTerminal() : root ? null : tr('app.fileActions.openFolderFirst');
  const kubeOpen = tr('app.serverItems.showingKube');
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
    item('files', 'app.serverItems.showFiles', t ? null : noTerminal(), () => {
      // A chat has no files of its own: its server's terminal comes to the front first.
      if (t && !scope.followed) links.showTab(t);
      links.showFiles();
    }),
    item('search', 'app.fileActions.searchNames', noRoot, () => {
      if (t && root)
        links.search({
          kind: 'fileSearch',
          source: { kind: 'ssh', connectionId: t.connectionId },
          root,
          mode: 'name',
        });
    }),
    item('chat', 'tree.chat', null, () =>
      links.chat(profile, t?.snapshot().directory ?? undefined),
    ),
    item(
      'review',
      'app.tabMenu.reviewChanges',
      live(t) ?? (t && !reviewable(t) ? tr('app.serverItems.noFolder') : null),
      () => t && links.review(t),
    ),
    item('forwardPort', 'app.serverItems.forwardPort', live(t), () => t && links.forwardPort(t)),
    item('portOpen', 'app.serverItems.checkPort', null, () => links.portOpen(profile.host)),
    item(
      'kube',
      'app.tabMenu.openKubernetesDashboard',
      live(t) ?? (kubeShown ? kubeOpen : null),
      () => {
        if (!t) return;
        links.showTab(t);
        t.view.set({ kube: true, kubeTerminal: false });
      },
    ),
  ];
}
