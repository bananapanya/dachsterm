import { sameSource, type Source } from './source';

type Listener = (source: Source) => boolean;

const listeners = new Set<Listener>();
/** A request no address bar took yet, because the file view is still being shown. */
let pending: { source: Source; at: number } | null = null;
/** How long a request waits for its file view to appear. Later, it would surprise. */
const waitMs = 2000;

/**
 * Puts the address bar of this place's file view into editing, from the palette. The view may
 * appear only after this call, when the sidebar was showing something else.
 */
export function requestAddressEdit(source: Source) {
  for (const listener of listeners) if (listener(source)) return void (pending = null);
  pending = { source, at: Date.now() };
}

/** The address bar of one place listens while it is mounted. */
export function onAddressEdit(source: Source, edit: () => void) {
  const listener: Listener = (wanted) => {
    if (!sameSource(wanted, source)) return false;
    edit();
    return true;
  };
  listeners.add(listener);
  if (pending && Date.now() - pending.at < waitMs && listener(pending.source)) pending = null;
  return () => void listeners.delete(listener);
}
