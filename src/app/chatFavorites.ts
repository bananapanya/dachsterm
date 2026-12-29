import type { ChatWorkspace } from '../features/chat/chatPlaces';
import { defaultFavoriteName, lastChoice } from '../features/agents/agentHere';
import { canChat, thisPc, type FolderFavorite } from './folderFavorites';

/** Where a chat opened from a folder favorite works, or null where no chat can run. */
export function workspaceAt({ place, folder, agent }: FolderFavorite): ChatWorkspace | null {
  if (!canChat(place)) return null;
  const { program } = agent;
  return place.kind === 'saved'
    ? { kind: 'ssh', profileId: place.profileId, folder, program }
    : { kind: 'local', folder, program };
}

/** The favorite a chat's workspace is kept as. `placeName` names it when it has no folder. */
export const favoriteOf = (w: ChatWorkspace, placeName: string): FolderFavorite => ({
  id: crypto.randomUUID(),
  name: defaultFavoriteName(w.folder, placeName),
  place: w.kind === 'ssh' ? { kind: 'saved', profileId: w.profileId } : thisPc,
  folder: w.folder,
  agent: { ...lastChoice(w.program), program: w.program },
  chat: true,
});
