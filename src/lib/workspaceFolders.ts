/**
 * The named workspace this run last opened or saved (IX.9), and its named folders. It lives in
 * memory only: nothing is restored at start, so after a restart there is none. The file views read
 * the folders for their address bar; the app sets them.
 */
export type FolderPlace =
  { kind: 'saved'; profileId: string } | { kind: 'local'; targetId: string };
export type NamedFolder = { name: string; place: FolderPlace; path: string };
export type CurrentWorkspace = { id: string; name: string; folders: NamedFolder[] };

/** The key the address bar's recent folders use: a saved session's ID, or a local shell's. */
export const placeKey = (place: FolderPlace) =>
  place.kind === 'saved' ? place.profileId : place.targetId;

let current: CurrentWorkspace | null = null;
const listeners = new Set<() => void>();

export const workspaceFolders = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  snapshot: () => current,
  set(next: CurrentWorkspace | null) {
    current = next;
    listeners.forEach((listener) => listener());
  },
  /** The named folders of one place, for its address bar. */
  of: (place: string) => current?.folders.filter((f) => placeKey(f.place) === place) ?? [],
};
