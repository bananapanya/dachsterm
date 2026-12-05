import { useSyncExternalStore } from 'react';

/**
 * The last work the start screen offers when the app starts with "ask" (AW.12), or after a restore
 * that did not finish twice in a row. The screen shows it as a card, never as a window in the way.
 */
export type LastWorkOffer = {
  tabs: number;
  agents: number;
  /** Offered because the last two starts did not finish opening it. */
  stalled: boolean;
  /** Why it could not be read or opened, when it could not; then it is not offered again. */
  problem?: string;
  /** Absent when there is nothing to open. */
  open?: () => void;
  dismiss: () => void;
};

let current: LastWorkOffer | null = null;
const listeners = new Set<() => void>();

export function offerLastWork(offer: LastWorkOffer | null) {
  current = offer;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => current;

export const useLastWorkOffer = () => useSyncExternalStore(subscribe, snapshot);
