import { createContext, useContext, useState } from 'react';

type Edited<Draft, Stored> = { source: Stored[]; rows: Draft[] };
export const RowDraftsContext = createContext<Map<string, unknown> | null>(null);

// Keep unfinished input in the editor. Only rows understood by the request engine
// enter the document used for dirty checks, saving and sending.
export function useEditableRows<Draft extends object, Stored extends Draft>(
  source: Stored[],
  blank: Draft,
  complete: (row: Draft) => row is Stored,
  change: (rows: Stored[]) => void,
  key?: string,
) {
  const cache = useContext(RowDraftsContext);
  const [edited, setEdited] = useState<Edited<Draft, Stored> | undefined>(() =>
    key ? (cache?.get(key) as Edited<Draft, Stored> | undefined) : undefined,
  );
  const matches = edited && (edited.source === source || (!edited.source.length && !source.length));
  const current: Draft[] = matches ? edited.rows : source;
  const last = current.at(-1);
  const rows = last && last !== source.at(-1) && !complete(last) ? current : [...current, blank];

  function publish(next: Draft[]) {
    // An older document can contain a rule the editor would not create today.
    // Editing a different row must preserve that original rule unchanged.
    const existing = new Set<Draft>(source);
    const stored = next.filter((row): row is Stored => existing.has(row) || complete(row));
    const changed = stored.length !== source.length || stored.some((row, i) => row !== source[i]);
    const edited =
      next.length === stored.length ? undefined : { source: changed ? stored : source, rows: next };
    if (key && cache) {
      if (edited) cache.set(key, edited);
      else cache.delete(key);
    }
    setEdited(edited);
    if (changed) change(stored);
  }
  function edit(index: number, patch: Partial<Draft>) {
    const next = [...current];
    next[index] = { ...rows[index], ...patch };
    publish(next);
  }
  function remove(index: number) {
    publish(current.filter((_, i) => i !== index));
  }
  return { rows, edit, remove, isBlank: (index: number) => index === current.length };
}
