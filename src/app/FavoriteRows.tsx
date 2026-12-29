import { agentNames } from '../features/agents/AgentHereDialog';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import { useTranslation } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import type { MenuItem } from '../components/ContextMenu';
import { Icon } from '../components/Icon';
import {
  dropFavorite,
  placeNameOf,
  useFavorites,
  type FavoriteActions,
  type FolderFavorite,
} from './folderFavorites';
import { ShortcutRows, type ShortcutRow } from './ShortcutRows';

/**
 * The connection tree's folder favorites. One click opens a chat in the folder or starts the agent
 * in a terminal, whichever the favorite was kept for; the menu has the other.
 */
export function FavoriteRows({
  profiles,
  locals,
  actions,
  chatAt,
}: {
  profiles: readonly Profile[];
  locals: readonly LocalTarget[];
  actions: FavoriteActions;
  /** Opens a chat at a favorite, or null where none can run. */
  chatAt: (favorite: FolderFavorite) => (() => void) | null;
}) {
  const t = useTranslation();
  const rows = useFavorites().map((f): ShortcutRow => {
    const agent = agentNames[f.agent.program];
    const inTerminal = actions.start(f);
    const asChat = chatAt(f);
    const go = f.chat ? asChat : inTerminal;
    const detail = `${placeNameOf(f.place, profiles, locals)} · ${f.folder || '~'}`;
    const place = `${f.name} · ${detail}`;
    const chatItem: MenuItem = {
      label: t('tree.folderFavoriteChat', { agent }),
      disabled: !asChat,
      run: () => asChat?.(),
    };
    const terminalItem: MenuItem = {
      label: t('tree.folderFavoriteStart', { agent }),
      disabled: !inTerminal,
      run: () => inTerminal?.(),
    };
    const [first, second] = f.chat ? [chatItem, terminalItem] : [terminalItem, chatItem];
    return {
      key: f.id,
      icon: f.chat ? 'chat' : 'folder',
      title: f.name,
      detail,
      badge: agent,
      note: go ? undefined : t('app.workspaceFolderItems.gone'),
      hint: !go
        ? t('tree.folderFavoriteGoneHint', { place })
        : f.chat
          ? t('tree.folderFavoriteChatHint', { place, agent })
          : t('tree.folderFavoriteHint', { place, agent }),
      go: () => go?.(),
      menuLabel: t('tree.folderFavoriteActions', { name: f.name }),
      items: () => [
        { ...first, shortcut: 'Enter' },
        second,
        { label: t('tree.edit'), separated: true, run: () => actions.edit(f) },
        {
          label: t('tree.unstar'),
          danger: true,
          separated: true,
          run: () => dropFavorite(f.id),
        },
      ],
      removeLabel: t('tree.folderFavoriteRemove', { name: f.name, detail }),
      removeTitle: t('tree.unstar'),
      remove: () => dropFavorite(f.id),
    };
  });
  if (rows.length) return <ShortcutRows label={t('tree.favorites')} rows={rows} />;
  // Where folders are kept is hard to find while none is.
  return (
    <div className="tree-empty">
      <button className="tree-add" onClick={() => actions.add()}>
        <Icon name="plus" size={14} />
        {t('tree.folderFavoriteAdd')}
      </button>
    </div>
  );
}
