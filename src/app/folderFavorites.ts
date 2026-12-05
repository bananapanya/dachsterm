import {
  choiceOf,
  favoriteNameProblem,
  isAgentCommand,
  startFolderProblem,
  type AgentCommand,
} from '../features/agents/agentHere';
import { buildAgentCommand, type AgentChoice } from '../features/agents/agentOptions';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { Profile } from '../lib/ipc';
import type { FolderPlace } from '../lib/workspaceFolders';
import type { Opening, TabPlace } from './tabOpening';
import { samePlace } from './workspaceFolderItems';

/**
 * A folder kept in the connection tree's favorites: one click opens a new tab on the same saved
 * session or shell of this PC, in that folder, and starts the agent there. The agent is kept as
 * its choice of mode and start way, so the line is built again from the options the app knows.
 */
export type FolderFavorite = {
  id: string;
  name: string;
  place: FolderPlace;
  /** Empty for the login folder of a server, or the home folder of this PC. */
  folder: string;
  agent: AgentChoice & { program: AgentCommand };
};

const storeKey = 'dachsterm.folderFavorites';
export const MAX_FAVORITES = 30;

function placeFrom(value: unknown): FolderPlace | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, profileId, targetId } = value as Record<string, unknown>;
  if (kind === 'saved' && typeof profileId === 'string' && profileId) return { kind, profileId };
  if (kind === 'local' && typeof targetId === 'string' && targetId) return { kind, targetId };
  return null;
}

/** One stored entry, or null when any part of it cannot be used as it is. */
function favoriteFrom(value: unknown): FolderFavorite | null {
  if (!value || typeof value !== 'object') return null;
  const { id, name, place, folder, agent } = value as Record<string, unknown>;
  const at = placeFrom(place);
  const program = (agent as { program?: unknown } | null)?.program;
  if (typeof id !== 'string' || !id || typeof name !== 'string' || favoriteNameProblem(name))
    return null;
  if (!at || typeof folder !== 'string' || startFolderProblem(at.kind === 'saved', folder))
    return null;
  if (!isAgentCommand(program)) return null;
  return { id, name, place: at, folder, agent: { ...choiceOf(program, agent), program } };
}

/** The saved favorites; a damaged list reads as empty and an unusable entry is left out. */
export function readFavorites(): FolderFavorite[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storeKey) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved
      .slice(0, MAX_FAVORITES)
      .map(favoriteFrom)
      .filter((f): f is FolderFavorite => !!f);
  } catch {
    // Not JSON or blocked storage: nothing was saved that can be read.
    return [];
  }
}

/** Stores the list; false when the storage refused it. */
export function writeFavorites(list: readonly FolderFavorite[]): boolean {
  try {
    localStorage.setItem(storeKey, JSON.stringify(list.slice(0, MAX_FAVORITES)));
    return true;
  } catch {
    // The caller tells the user the favorite was not kept.
    return false;
  }
}

/**
 * The list with `favorite` in it: in place of the one with its ID, else of one with the same place,
 * folder and agent, which it then stands for; otherwise at the end. Null when the list is full.
 * An edit that makes a favorite the same as another drops the other.
 */
export function withFavorite(
  list: readonly FolderFavorite[],
  favorite: FolderFavorite,
): FolderFavorite[] | null {
  const same = (f: FolderFavorite) =>
    samePlace(f.place, favorite.place) &&
    f.folder === favorite.folder &&
    f.agent.program === favorite.agent.program;
  const own = list.findIndex((f) => f.id === favorite.id);
  if (own >= 0)
    return list.map((f, i) => (i === own ? favorite : f)).filter((f, i) => i === own || !same(f));
  const at = list.findIndex(same);
  if (at >= 0) return list.map((f, i) => (i === at ? { ...favorite, id: f.id } : f));
  return list.length >= MAX_FAVORITES ? null : [...list, favorite];
}

/** The place a favorite opens on now, or null when its session or shell is gone. */
export function tabPlaceOf(
  favorite: FolderFavorite,
  profiles: readonly Profile[],
  locals: readonly LocalTarget[],
): TabPlace | null {
  const { place } = favorite;
  if (place.kind === 'saved') {
    const profile = profiles.find((p) => p.id === place.profileId);
    return profile ? { kind: 'saved', profile } : null;
  }
  const target = locals.find((t) => t.id === place.targetId);
  return target ? { kind: 'local', target } : null;
}

/** The place a tab's agent start is kept under, or null for a place a favorite cannot keep. */
export function favoritePlaceOf(place: TabPlace): FolderPlace | null {
  if (place.kind === 'saved') return { kind: 'saved', profileId: place.profile.id };
  // The cluster tab of this PC is opened from its own row, not as a plain shell.
  return place.cluster ? null : { kind: 'local', targetId: place.target.id };
}

/**
 * How a tab opens to start `command` in `folder`. A server shell gets `cd` and the command in one
 * line; a shell of this PC starts in the folder and gets only the command.
 */
export function agentOpening(
  place: TabPlace,
  folder: string,
  command: string,
  beside?: Opening['beside'],
  channel?: boolean,
): Opening {
  const joins = channel ? { channel: true as const } : {};
  return place.kind === 'saved'
    ? { ...joins, beside, launch: { folder, command } }
    : { ...joins, beside, folder: folder || undefined, launch: { folder: '', command } };
}

export const favoriteCommand = (favorite: FolderFavorite) => buildAgentCommand(favorite.agent);
