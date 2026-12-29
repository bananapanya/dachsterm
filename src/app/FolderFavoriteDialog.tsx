import { useState } from 'react';
import { Dialog } from '../components/Dialog';
import { agentNames } from '../features/agents/AgentHereDialog';
import {
  defaultFavoriteName,
  favoriteNameProblem,
  lastChoice,
  MAX_FAVORITE_NAME,
  startFolderProblem,
  type AgentCommand,
} from '../features/agents/agentHere';
import { recentFoldersAt } from '../features/chat/chatFolders';
import { PlaceFolderFields } from '../features/chat/PlaceFolderFields';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import { tr } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import { placeKey, type FolderPlace } from '../lib/workspaceFolders';
import {
  canChat,
  placeNameOf,
  thisPc,
  type FavoriteDraft,
  type FolderFavorite,
} from './folderFavorites';

type Way = `${'chat' | 'terminal'}:${AgentCommand}`;
const ways: readonly Way[] = ['chat:claude', 'chat:codex', 'terminal:claude', 'terminal:codex'];
const wayLabel = (way: Way) => {
  const [where, agent] = way.split(':') as ['chat' | 'terminal', AgentCommand];
  return tr(where === 'chat' ? 'app.folderFavorite.asChat' : 'app.folderFavorite.inTerminal', {
    agent: agentNames[agent],
  });
};

/**
 * Keeps a folder in the connection tree's favorites, or changes one that opens as a chat (AC.14):
 * the computer, the folder, what one click opens there, and a name.
 */
export function FolderFavoriteDialog({
  from,
  favorite,
  profiles,
  locals,
  keep,
  close,
}: {
  /** The place and folder to start from, such as a folder of the file list. */
  from?: FavoriteDraft;
  /** The favorite to change. */
  favorite?: FolderFavorite;
  profiles: readonly Profile[];
  locals: readonly LocalTarget[];
  /** Returns why it could not be kept, which the dialog then shows and stays open. */
  keep: (favorite: FolderFavorite) => string | null;
  close: () => void;
}) {
  const start = favorite ?? from;
  const own = start?.place;
  // The shells of this PC share its files, so they read as one place.
  const shell = own?.kind === 'local' && canChat(own);
  const [place, setPlace] = useState<FolderPlace>(own && !shell ? own : thisPc);
  const [folder, setFolder] = useState(start?.folder ?? '');
  const [chosen, setWay] = useState<Way>(
    `${favorite && !favorite.chat ? 'terminal' : 'chat'}:${start?.agent?.program ?? 'claude'}`,
  );
  const [name, setName] = useState(favorite?.name ?? '');
  const [failed, setFailed] = useState<string | null>(null);
  const places: FolderPlace[] = [
    thisPc,
    ...locals
      .filter((l) => l.kind === 'wsl')
      .map((l): FolderPlace => ({ kind: 'local', targetId: l.id })),
    ...profiles
      .filter((p) => (p.protocol ?? 'ssh') === 'ssh')
      .map((p): FolderPlace => ({ kind: 'saved', profileId: p.id })),
  ];
  const placeName = placeNameOf(place, profiles, locals);
  const offered = ways.filter((way) => canChat(place) || way.startsWith('terminal'));
  const way = offered.includes(chosen) ? chosen : offered[0];
  const typed = folder.trim();
  const error = startFolderProblem(place.kind === 'saved', typed);
  const keptName = name.trim() || defaultFavoriteName(typed, placeName);
  const nameProblem = favoriteNameProblem(keptName) ? tr('agents.agentHere.checkName') : null;
  return (
    <Dialog
      title={tr(favorite ? 'app.folderFavorite.editTitle' : 'app.folderFavorite.addTitle')}
      description={tr('app.folderFavorite.description')}
      size="small"
      close={close}
    >
      <form
        className="chat-open"
        onSubmit={(e) => {
          e.preventDefault();
          if (error || nameProblem) return;
          const [where, program] = way.split(':') as ['chat' | 'terminal', AgentCommand];
          const problem = keep({
            id: favorite?.id ?? crypto.randomUUID(),
            name: keptName,
            // A terminal opens in the shell the folder was shown for; a chat needs none.
            place: place === thisPc && shell && where === 'terminal' ? own : place,
            folder: typed,
            agent: { ...lastChoice(program), program },
            ...(where === 'chat' ? { chat: true } : {}),
          });
          if (problem) setFailed(problem);
          else close();
        }}
      >
        <PlaceFolderFields
          places={places.map((p) => ({
            value: `${p.kind}:${placeKey(p)}`,
            label: placeNameOf(p, profiles, locals),
          }))}
          place={`${place.kind}:${placeKey(place)}`}
          setPlace={(value) => {
            setPlace(places.find((p) => `${p.kind}:${placeKey(p)}` === value) ?? thisPc);
            setFolder('');
          }}
          remote={place.kind === 'saved'}
          browse={place === thisPc}
          folder={folder}
          setFolder={setFolder}
          recent={
            place.kind === 'saved'
              ? recentFoldersAt(place.profileId)
              : place === thisPc
                ? recentFoldersAt(null)
                : []
          }
          error={error}
        />
        <label>
          {tr('app.folderFavorite.way')}
          <select value={way} onChange={(e) => setWay(e.target.value as Way)}>
            {offered.map((o) => (
              <option key={o} value={o}>
                {wayLabel(o)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('agents.agentHere.favoriteName')}
          <input
            value={name}
            placeholder={defaultFavoriteName(typed, placeName)}
            maxLength={MAX_FAVORITE_NAME}
            aria-invalid={!!nameProblem}
            onChange={(e) => setName(e.target.value)}
          />
          {nameProblem && <span className="field-help chat-open-error">{nameProblem}</span>}
        </label>
        {failed && (
          <p role="alert" className="field-help chat-open-error">
            {failed}
          </p>
        )}
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button className="primary" disabled={!!error || !!nameProblem}>
            {tr(favorite ? 'common.save' : 'common.add')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
