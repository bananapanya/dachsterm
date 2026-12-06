import { useTranslation } from '../lib/i18n';
import {
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuItem,
  type MenuPoint,
} from '../components/ContextMenu';
import { Icon, type IconName } from '../components/Icon';
import { apiRequestItems } from '../components/apiRequestMenu';
import type { LocalCatalog, LocalTarget } from '../features/terminal/sessionTypes';
import { ImportOffer } from '../features/sessions/FoundSources';
import { useHandoff } from '../lib/handoff';
import { desktop, userAtHost, type Group, type Profile } from '../lib/ipc';
import { shortcutOf } from './actionCatalog';
import { requestSettings } from '../lib/settingsRequest';
import {
  connectionSections,
  LOCAL_CLUSTER,
  readFolded,
  writeFolded,
  type LocalClusterProfile,
  type TreeFolder,
} from './connectionSections';
import { RecentChats, type ChatShortcuts } from './RecentChats';
import { ShortcutRows, type ShortcutRow } from './ShortcutRows';
import './connectionTree.css';

export type TreeActions = {
  connect: (profile: Profile) => void;
  /** Asking for a folder and a preset to start a CLI agent in a new SSH tab; folder favorites. */
  agents: { ask: (profile: Profile) => void; favorites: ShortcutRow[] };
  /** Opening a session as a chat, and the workspaces chats were opened in. */
  chats: ChatShortcuts;
  edit: (profile: Profile) => void;
  toggleFavorite: (profile: Profile) => void;
  duplicate: (profile: Profile) => void;
  remove: (profile: Profile) => void;
  /** A new connection, saved in the group when one is given. */
  newConnection: (groupId?: string) => void;
  newGroup: (parentId?: string) => void;
  editGroup: (group: Group) => void;
  openLocal: (target: LocalTarget, cluster?: LocalClusterProfile) => void;
  /** The dialog that lists every local shell with its description. */
  pickLocal: () => void;
  refreshLocal: () => void;
  /** What is open for a session, beside its row; null when nothing is. */
  badges?: (profile: Profile) => ReactNode;
};

/** Which sections and folders are folded, remembered across starts. */
export function useFolded() {
  const [folded, setFolded] = useState(readFolded);
  const set = (key: string, fold: boolean) =>
    setFolded((previous) => {
      if (previous.has(key) === fold) return previous;
      const next = new Set(previous);
      if (fold) next.add(key);
      else next.delete(key);
      writeFolded(next);
      return next;
    });
  return {
    folded,
    toggle: (key: string) => set(key, !folded.has(key)),
    unfold: (key: string) => set(key, false),
  };
}

type Menu = { at: MenuPoint; label: string; items: MenuItem[] };

/**
 * Local terminals and saved connections in one tree of foldable sections. A connection opens on
 * double-click or Enter, a local terminal on a single click as before. Everything else is in the
 * right-click menu of the row or section, which Shift+F10, the menu key and the ⋯ button also open.
 * A search replaces the sections with one flat list of matches.
 */
export function ConnectionTree({
  profiles,
  groups,
  query,
  local,
  localLoading,
  folded,
  toggle,
  actions,
}: {
  profiles: Profile[];
  groups: Group[];
  query: string;
  local: LocalCatalog;
  localLoading: boolean;
  folded: Set<string>;
  toggle: (key: string) => void;
  actions: TreeActions;
}) {
  const t = useTranslation();
  const [menu, setMenu] = useState<Menu | null>(null);
  const handoff = useHandoff();
  const sections = connectionSections(profiles, groups, query);
  const term = query.trim().toLocaleLowerCase();
  const locals = local.targets.filter((t) => t.name.toLocaleLowerCase().includes(term));
  const menuHandlers = (label: string, items: () => MenuItem[]) => ({
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      setMenu({ at: { x: e.clientX, y: e.clientY }, label, items: items() });
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (!isMenuKey(e)) return false;
      e.preventDefault();
      setMenu({ at: anchorBelow(e.currentTarget), label, items: items() });
      return true;
    },
  });
  const savedItems = (): MenuItem[] => [
    {
      label: t('tree.new'),
      shortcut: shortcutOf('connection.new'),
      run: () => actions.newConnection(),
    },
    { label: t('tree.newGroup'), run: () => actions.newGroup() },
    { label: t('tree.import'), run: () => requestSettings({ section: 'transfer' }) },
  ];
  /** A double-click or Enter: a terminal, or the chat start screen when set so (AC.6). */
  const openSession = (p: Profile) =>
    actions.chats.opens(p) ? actions.chats.ask(p) : actions.connect(p);
  const enter = (chat: boolean, p: Profile) =>
    actions.chats.opens(p) === chat ? 'Enter' : undefined;
  const profileItems = (p: Profile): MenuItem[] => [
    { label: t('ssh.connect'), shortcut: enter(false, p), run: () => actions.connect(p) },
    ...((p.protocol ?? 'ssh') === 'ssh'
      ? [
          { label: t('tree.chat'), shortcut: enter(true, p), run: () => actions.chats.ask(p) },
          { label: t('tree.agent'), run: () => actions.agents.ask(p) },
          ...apiRequestItems(handoff, 'http://127.0.0.1/', p.id),
          ...(handoff.can('portOpenCheck')
            ? [
                {
                  label: t('app.serverItems.checkPort'),
                  // From this PC: whether the server can be reached is what is being asked.
                  run: () => handoff.send({ kind: 'portOpenCheck', host: p.host, profileId: null }),
                },
              ]
            : []),
        ]
      : []),
    { label: t('tree.edit'), run: () => actions.edit(p) },
    { label: p.favorite ? t('tree.unstar') : t('tree.star'), run: () => actions.toggleFavorite(p) },
    { label: t('tree.duplicate'), run: () => actions.duplicate(p) },
    { label: t('tree.delete'), danger: true, separated: true, run: () => actions.remove(p) },
  ];

  /**
   * One saved connection. Favorites and recent rows repeat a connection that also sits in its
   * group, so they carry their own class: `.profile-card` stays one row per connection.
   */
  const row = (p: Profile, depth: number, section: 'saved' | 'match' | 'favorite' | 'recent') => {
    const handlers = menuHandlers(t('tree.profileActions', { name: p.name }), () =>
      profileItems(p),
    );
    const protocol = p.protocol ?? 'ssh';
    const shortcut = section === 'favorite' || section === 'recent';
    const open = actions.badges?.(p);
    return (
      <article
        key={`${section}-${p.id}`}
        className={`${shortcut ? 'profile-shortcut' : 'profile-card'}${open ? ' with-open' : ''}`}
        style={indent(depth)}
      >
        <button
          className={shortcut ? 'profile-shortcut-target' : 'profile-target'}
          onDoubleClick={() => openSession(p)}
          onContextMenu={handlers.onContextMenu}
          onKeyDown={(e) => {
            if (handlers.onKeyDown(e)) return;
            if (e.key !== 'Enter') return;
            // Connecting may open a dialog whose field takes focus now; the same press would
            // then submit it empty.
            e.preventDefault();
            openSession(p);
          }}
          title={t('tree.rowHint', { address: `${userAtHost(p)}:${p.port}` })}
        >
          <Icon name={p.workspace === 'kubernetes' ? 'kube' : 'server'} size={14} />
          <strong>{p.name}</strong>
          {protocol !== 'ssh' && (
            <span className={`protocol-badge ${protocol}`}>{protocol.toUpperCase()}</span>
          )}
          <span className="row-detail">{protocol === 'serial' ? p.host : userAtHost(p)}</span>
        </button>
        {open}
      </article>
    );
  };

  const head = (
    key: string,
    title: string,
    icon: IconName,
    count: number | null,
    depth: number,
    items?: () => MenuItem[],
  ) => {
    const handlers = items ? menuHandlers(t('tree.actions', { name: title }), items) : null;
    return (
      <div className="tree-head" style={indent(depth)} onContextMenu={handlers?.onContextMenu}>
        <button
          className="tree-toggle"
          aria-expanded={!folded.has(key)}
          onClick={() => toggle(key)}
          onKeyDown={(e) => handlers?.onKeyDown(e)}
        >
          <span className="tree-chevron">
            <Icon name="chevron" size={12} />
          </span>
          <Icon name={icon} size={14} />
          <span className="tree-title">{title}</span>
          {count !== null && <small className="tree-count">{count}</small>}
        </button>
        {items && (
          <button
            className="tree-more"
            aria-label={t('tree.actions', { name: title })}
            onClick={(e) =>
              setMenu({
                at: anchorBelow(e.currentTarget),
                label: t('tree.actions', { name: title }),
                items: items(),
              })
            }
          >
            <Icon name="more" size={14} />
          </button>
        )}
      </div>
    );
  };

  const section = (
    key: string,
    title: string,
    icon: IconName,
    count: number | null,
    children: ReactNode,
    items?: () => MenuItem[],
  ) => (
    <section className="tree-section" aria-label={title}>
      {head(key, title, icon, count, 0, items)}
      {!folded.has(key) && children}
    </section>
  );

  const folder = (f: TreeFolder, depth: number): ReactNode => (
    <div key={f.group.id} className="tree-folder" role="group" aria-label={f.group.name}>
      {head(f.group.id, f.group.name, 'folder', null, depth, () => [
        { label: t('tree.newInGroup'), run: () => actions.newConnection(f.group.id) },
        { label: t('tree.subgroup'), run: () => actions.newGroup(f.group.id) },
        { label: t('tree.editGroup'), separated: true, run: () => actions.editGroup(f.group) },
      ])}
      {!folded.has(f.group.id) && (
        <>
          {f.folders.map((child) => folder(child, depth + 1))}
          {f.profiles.map((p) => row(p, depth + 1, 'saved'))}
        </>
      )}
    </div>
  );

  const clusterShell = local.targets[0];
  const showCluster = clusterShell && t('tree.cluster').toLocaleLowerCase().includes(term);
  const localRows = (
    <div className="local-targets">
      {showCluster && (
        <button
          className="nav-item local-target"
          style={indent(1)}
          onClick={() => actions.openLocal(clusterShell, LOCAL_CLUSTER)}
          title={t('tree.clusterHint')}
        >
          <Icon name="kube" size={14} />
          <span>{t('tree.cluster')}</span>
        </button>
      )}
      {locals.map((target) => (
        <button
          key={target.id}
          className="nav-item local-target"
          style={indent(1)}
          onClick={() => actions.openLocal(target)}
          title={t('tree.openShell', { name: target.name })}
        >
          <Icon name="terminal" size={14} />
          <span>{target.name}</span>
          {target.kind === 'wsl' && <small>WSL</small>}
        </button>
      ))}
      {localLoading && (
        <p className="tree-note" role="status">
          {t('tree.discovering')}
        </p>
      )}
      {!desktop && <p className="tree-note">{t('tree.desktopDiscovery')}</p>}
      {local.warning && (
        <p className="tree-note" role="status">
          {local.warning}
        </p>
      )}
    </div>
  );

  const searching = term !== '';
  const folderStars = actions.agents.favorites;
  const starred = sections.favorites.length + folderStars.length;
  return (
    <div className="conn-tree">
      {searching ? (
        <section className="tree-section" aria-label={t('tree.results')}>
          {(locals.length > 0 || showCluster) && localRows}
          {sections.matches.map((p) => row(p, 1, 'match'))}
          {!locals.length && !showCluster && !sections.matches.length && (
            <p className="tree-empty">{t('tree.noResults')}</p>
          )}
        </section>
      ) : (
        <>
          {starred > 0 &&
            section('favorites', t('tree.favorites'), 'star', starred, [
              ...sections.favorites.map((p) => row(p, 1, 'favorite')),
              <ShortcutRows key="folders" label={t('tree.favorites')} rows={folderStars} />,
            ])}
          {sections.recent.length > 0 &&
            section(
              'recent',
              t('tree.recent'),
              'clock',
              null,
              sections.recent.map((p) => row(p, 1, 'recent')),
            )}
          {actions.chats.recent.length > 0 &&
            section(
              'chats',
              t('tree.chats'),
              'chat',
              null,
              <RecentChats rows={actions.chats.recent} />,
            )}
          {section('local', t('tree.local'), 'terminal', local.targets.length, localRows, () => [
            {
              label: t('tree.localTerminal'),
              shortcut: shortcutOf('terminal.local'),
              run: actions.pickLocal,
            },
            {
              label: t('tree.refresh'),
              disabled: !desktop || localLoading,
              run: actions.refreshLocal,
            },
          ])}
          {section(
            'saved',
            t('tree.connections'),
            'server',
            profiles.length,
            profiles.length || groups.length ? (
              <>
                {sections.folders.map((f) => folder(f, 1))}
                {sections.profiles.map((p) => row(p, 1, 'saved'))}
              </>
            ) : (
              <div className="tree-empty">
                <p>{t('tree.empty')}</p>
                <button className="link-button" onClick={() => actions.newConnection()}>
                  {t('tree.add')}
                </button>
                <ImportOffer />
              </div>
            ),
            savedItems,
          )}
        </>
      )}
      {menu && (
        <ContextMenu
          label={menu.label}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </div>
  );
}
const indent = (depth: number) => ({ '--depth': depth }) as CSSProperties;
