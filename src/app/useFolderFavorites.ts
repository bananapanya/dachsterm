import { useState } from 'react';
import { agentNames } from '../features/agents/AgentHereDialog';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import { tr } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import {
  agentOpening,
  favoriteCommand,
  MAX_FAVORITES,
  readFavorites,
  tabPlaceOf,
  withFavorite,
  writeFavorites,
  type FolderFavorite,
} from './folderFavorites';
import type { ShortcutRow } from './ShortcutRows';
import type { Opening, TabPlace } from './tabOpening';

/**
 * The folder favorites of the connection tree: keeping one from an agent start, and the rows that
 * start it again in one click. `edit` asks for the favorite's new folder, mode and name.
 */
export function useFolderFavorites({
  profiles,
  locals,
  open,
  edit,
}: {
  profiles: readonly Profile[];
  locals: readonly LocalTarget[];
  open: (place: TabPlace, opening: Opening) => void;
  edit: (favorite: FolderFavorite, placeName: string) => void;
}) {
  const [list, setList] = useState(readFavorites);
  const save = (next: FolderFavorite[]) => {
    if (!writeFavorites(next)) return false;
    setList(next);
    return true;
  };
  /** Adds the favorite, or replaces the one it stands for; the reason when it was not kept. */
  const keep = (favorite: FolderFavorite): string | null => {
    const next = withFavorite(list, favorite);
    if (!next) return tr('tree.folderFavoriteFull', { max: MAX_FAVORITES });
    return save(next) ? null : tr('tree.folderFavoriteNotSaved');
  };
  const placeNameOf = ({ place }: FolderFavorite) =>
    (place.kind === 'saved'
      ? profiles.find((p) => p.id === place.profileId)?.name
      : locals.find((l) => l.id === place.targetId)?.name) ?? tr('app.workspaceFolderItems.gone');

  const rows = list.map((f): ShortcutRow => {
    const place = tabPlaceOf(f, profiles, locals);
    const agent = agentNames[f.agent.program];
    const detail = `${placeNameOf(f)} · ${f.folder || '~'}`;
    const go = () =>
      place &&
      open(place, agentOpening(place, f.folder, favoriteCommand(f), undefined, f.agent.channel));
    const remove = () => void save(list.filter((other) => other.id !== f.id));
    return {
      key: f.id,
      icon: 'folder',
      title: f.name,
      detail,
      badge: agent,
      note: place ? undefined : tr('app.workspaceFolderItems.gone'),
      hint: tr(place ? 'tree.folderFavoriteHint' : 'tree.folderFavoriteGoneHint', {
        place: `${f.name} · ${detail}`,
        agent,
      }),
      go,
      menuLabel: tr('tree.folderFavoriteActions', { name: f.name }),
      items: () => [
        {
          label: tr('tree.folderFavoriteStart', { agent }),
          shortcut: 'Enter',
          disabled: !place,
          run: go,
        },
        { label: tr('tree.edit'), run: () => edit(f, placeNameOf(f)) },
        { label: tr('tree.unstar'), danger: true, separated: true, run: remove },
      ],
      removeLabel: tr('tree.folderFavoriteRemove', { name: f.name, detail }),
      removeTitle: tr('tree.unstar'),
      remove,
    };
  });
  return { rows, keep };
}
