import { sameSource, type Source } from './source';

/**
 * What the address bar of one place's file view is asked to do: start editing (the palette), or
 * go to a folder and select an entry there (the search tab's "show in folder").
 */
export type AddressRequest = { kind: 'edit' } | { kind: 'go'; folder: string; select?: string };

type Listener = (source: Source, request: AddressRequest) => boolean;

const listeners = new Set<Listener>();
/** A request no address bar took yet, because the file view is still being shown. */
let pending: { source: Source; request: AddressRequest; at: number } | null = null;
/** How long a request waits for its file view to appear. Later, it would surprise. */
const waitMs = 2000;

function send(source: Source, request: AddressRequest) {
  for (const listener of listeners) if (listener(source, request)) return void (pending = null);
  pending = { source, request, at: Date.now() };
}

/**
 * Puts the address bar of this place's file view into editing, from the palette. The view may
 * appear only after this call, when the sidebar was showing something else.
 */
export const requestAddressEdit = (source: Source) => send(source, { kind: 'edit' });

/** Takes this place's file view to a folder, with `select` chosen there when it is given. */
export const requestAddressGo = (source: Source, folder: string, select?: string) =>
  send(source, { kind: 'go', folder, select });

/** The address bar of one place listens while it is mounted. */
export function onAddressRequest(source: Source, handle: (request: AddressRequest) => void) {
  const listener: Listener = (wanted, request) => {
    if (!sameSource(wanted, source)) return false;
    handle(request);
    return true;
  };
  listeners.add(listener);
  if (pending && Date.now() - pending.at < waitMs && listener(pending.source, pending.request))
    pending = null;
  return () => void listeners.delete(listener);
}
