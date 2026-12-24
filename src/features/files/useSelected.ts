import { useMemo } from 'react';
import { childPath, withoutNested } from './fileList';

/** The selected rows of a file panel: their names for drawing, and the paths an action takes. */
export function useSelected(selection: string[], folder: string) {
  const selectedNames = useMemo(() => new Set(selection), [selection]);
  const selectedPaths = useMemo(
    () => withoutNested(selection).map((name) => childPath(folder, name)),
    [selection, folder],
  );
  return { selectedNames, selectedPaths };
}
