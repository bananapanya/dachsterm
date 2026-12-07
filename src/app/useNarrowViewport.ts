import { useSyncExternalStore } from 'react';

const narrowMedia = () => window.matchMedia('(max-width: 700px)');
export const isNarrowViewport = () => narrowMedia().matches;

function subscribeNarrowViewport(listener: () => void) {
  const media = narrowMedia();
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

/** A window this narrow shows one group and turns the sidebar into a drawer. */
export const useNarrowViewport = () =>
  useSyncExternalStore(subscribeNarrowViewport, isNarrowViewport);
