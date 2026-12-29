// Isolated UI fixture. This is not part of the production entry point.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ActionContext } from '../../../src/app/actionCatalog';
import { CommandPalette } from '../../../src/app/CommandPalette';
import { ConnectionTree } from '../../../src/app/ConnectionTree';
import { paletteItems } from '../../../src/app/paletteItems';
import { runningTunnels } from '../../../src/app/runningTunnels';
import type { ServerLinks } from '../../../src/app/serverItems';
import { serverScope, type ChatPlace } from '../../../src/app/serverScope';
import { useSessionBadges } from '../../../src/app/SessionBadges';
import type { Layout, TabRef } from '../../../src/app/workspaceLayout';
import { tabKey } from '../../../src/app/workspaceLayout';
import type { TerminalSession } from '../../../src/features/terminal/session';
import type { TunnelStatus } from '../../../src/features/tunnels/serverPorts';
import { HandoffContext, type Handoff } from '../../../src/lib/handoff';
import { blankProfile, type Profile } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __serverScope: {
      /** What the palette's server items opened, by name and target. */
      calls: string[];
      handoffs: Handoff[];
    };
  }
}
const record = (window.__serverScope = { calls: [], handoffs: [] } as Window['__serverScope']);

const params = new URLSearchParams(location.search);
/** The focused tab: `ssh`, `closed`, `file`, `chat`, `local`, `pod` or `ftp`. */
const focus = params.get('focus') ?? 'ssh';
const width = Number(params.get('width')) || 320;

const profile = (id: string, name: string, protocol: Profile['protocol'] = 'ssh'): Profile => ({
  ...blankProfile(),
  id,
  name,
  host: `${id}.example`,
  username: 'deploy',
  protocol,
});
const web = profile('web', 'prod-web');
const db = profile('db', 'prod-db');
const files = profile('files', 'file-share', 'ftp');

const session = (
  tabId: string,
  kind: TerminalSession['kind'],
  of: Profile,
  status = 'connected',
): TerminalSession =>
  ({
    tabId,
    kind,
    profile: of,
    connectionId: `c-${tabId}`,
    snapshot: () => ({ status, message: '', directory: '/srv/app' }),
    fileLocation: () => '/srv',
    view: { snapshot: () => ({ kube: false, kubeTerminal: false }), set: () => {} },
  }) as unknown as TerminalSession;

const sessions = [
  session('t1', 'ssh', web),
  session('t2', 'ssh', web, 'closed'),
  session('t3', 'ssh', db),
  session('t4', 'ftp', files),
];
const local = session('l1', 'local', { ...blankProfile(), id: 'local:zsh', name: 'zsh' });
const pod = session('p1', 'pod', { ...blankProfile(), name: 'api-0' });
const chats: ChatPlace[] = [{ tab: { kind: 'chat', id: 'a' }, profileId: 'web' }];
const tabs: TabRef[] = [
  ...sessions.map((s): TabRef => ({ kind: 'session', tabId: s.tabId })),
  { kind: 'chat', id: 'a' },
];
const tunnels = [
  { id: 'c-t1:saved', connectionId: 'c-t1', status: 'running' },
  { id: 'c-t3:kube-pf-1', connectionId: 'c-t3', status: 'running' },
] as TunnelStatus[];
runningTunnels.set(tunnels);

const owner = {
  ssh: sessions[0],
  closed: sessions[1],
  file: sessions[0],
  chat: undefined,
  local,
  pod,
  ftp: sessions[3],
}[focus];
const scope = serverScope(owner, focus === 'chat' ? 'web' : null, sessions, [web, db, files]);

function Page() {
  const [active, setActive] = useState('session:t3');
  const [palette, setPalette] = useState(false);
  const layout = {
    root: { type: 'group', id: 'g', tabs, active },
    focused: 'g',
  } as unknown as Layout;
  const workspace = {
    layout,
    focusedGroup: { id: 'g', tabs, active },
    groupCount: 1,
    open: (tab: TabRef) => setActive(tabKey(tab)),
  };
  const badges = useSessionBadges({
    workspace: workspace as never,
    tabs: sessions,
    chats,
    closeDrawer: () => void record.calls.push('closeDrawer'),
    tunnels: () => void record.calls.push('tunnels'),
  });
  const context = {
    narrow: false,
    selected: focus === 'ssh' || focus === 'closed' ? owner : undefined,
    workspace,
  } as unknown as ActionContext;
  const log = (name: string) => (target?: { tabId?: string } | string) =>
    void record.calls.push(
      `${name}${typeof target === 'string' ? `:${target}` : target?.tabId ? `:${target.tabId}` : ''}`,
    );
  const links: ServerLinks = {
    focused: (t) => t === context.selected,
    showTab: log('showTab'),
    showFiles: log('showFiles'),
    search: (place) => void record.calls.push(`search:${place.root}`),
    chat: (p, folder) => void record.calls.push(`chat:${p.id}:${folder}`),
    review: log('review'),
    forwardPort: log('forwardPort'),
    portOpen: (host) => void record.calls.push(`portOpen:${host}`),
  };
  return (
    <div style={{ display: 'flex', gap: 16 }}>
      <div className="workspace-sidebar" style={{ width, display: 'flex' }}>
        <aside className="sessions connections-view" aria-label="세션 탐색">
          <ConnectionTree
            profiles={[web, db, files, profile('idle', 'idle-box')]}
            groups={[]}
            query=""
            local={{ targets: [], warning: null }}
            localLoading={false}
            folded={new Set()}
            toggle={() => {}}
            actions={{
              connect: () => {},
              agents: {
                ask: () => {},
                favorites: { start: () => null, edit: () => {}, add: () => {} },
              },
              chats: { ask: () => {}, opens: () => false, at: () => null, recent: [] },
              edit: () => {},
              toggleFavorite: () => {},
              duplicate: () => {},
              remove: () => {},
              newConnection: () => {},
              newGroup: () => {},
              editGroup: () => {},
              openLocal: () => {},
              pickLocal: () => {},
              refreshLocal: () => {},
              badges,
            }}
          />
        </aside>
      </div>
      <div>
        <output aria-label="포커스된 탭">{active}</output>
        <button onClick={() => setPalette(true)}>팔레트</button>
        {palette && (
          <CommandPalette
            items={(snippets, handoff) =>
              paletteItems(
                context,
                {
                  profiles: [web, db, files],
                  connect: () => {},
                  locals: [],
                  openLocal: () => {},
                  sessions,
                  tabTitle: () => undefined,
                  chats: [],
                  openSnippet: () => {},
                  server: scope,
                },
                snippets,
                {
                  ...links,
                  portOpen: (host) =>
                    handoff.send({ kind: 'portOpenCheck', host, profileId: null }),
                },
              )
            }
            close={() => setPalette(false)}
          />
        )}
      </div>
    </div>
  );
}

applyTheme(getCurrentTheme());
const handoff = {
  send: (sent: Handoff) => void record.handoffs.push(sent),
  can: () => true,
};
createRoot(document.getElementById('root')!).render(
  <HandoffContext value={handoff}>
    <Page />
  </HandoffContext>,
);
