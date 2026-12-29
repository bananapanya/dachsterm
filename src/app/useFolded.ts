import { useState } from 'react';
import { readFolded, writeFolded } from './connectionSections';

/** Which sections and folders are folded, remembered across starts. */
export function useFolded() {
  const [folded, setFolded] = useState(readFolded);
  const set = (key: string, fold: boolean) =>
    setFolded((previous) => {
      if (previous.has(key) === fold) return previous;
      const next = new Set(previous);
      if (fold) next.add(key);
      else next.delete(key);
      writeFolded(next);
      return next;
    });
  return {
    folded,
    toggle: (key: string) => set(key, !folded.has(key)),
  };
}
