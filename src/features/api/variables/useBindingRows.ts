import { useContext, useState } from 'react';
import type { RequestData, Row } from '../request/model';
import { RowDraftsContext } from '../request/useEditableRows';

type Phase = 'variables' | 'preRequest';
type Binding = { phase: Phase; row: Row };
type Sources = Pick<RequestData, Phase>;
type Edited = { document: RequestData; sources: Sources; rows: Binding[] };
const empty: Binding = { phase: 'variables', row: { name: '', value: '' } };
const cacheKey = 'requestBindings';

export function useBindingRows(
  doc: RequestData,
  original: RequestData | undefined,
  patch: (fields: Sources) => void,
) {
  const cache = useContext(RowDraftsContext);
  const [edited, setEdited] = useState(() => cache?.get(cacheKey) as Edited | undefined);
  const matches =
    edited &&
    edited.sources.variables === doc.variables &&
    edited.sources.preRequest === doc.preRequest &&
    (doc !== original || doc === edited.document);
  const current: Binding[] = matches
    ? edited.rows
    : [
        ...(doc.variables ?? []).map((row): Binding => ({ phase: 'variables', row })),
        ...(doc.preRequest ?? []).map((row): Binding => ({ phase: 'preRequest', row })),
      ];
  const rows = [...current, empty];

  function publish(next: Binding[]) {
    // An older request may already contain an unnamed row. Keep it when a neighbour is edited.
    const existing = new Set([...(doc.variables ?? []), ...(doc.preRequest ?? [])]);
    function source(phase: Phase) {
      const list = next
        .filter((item) => item.phase === phase && (existing.has(item.row) || item.row.name.trim()))
        .map((item) => item.row);
      const previous = doc[phase];
      if (!list.length && !(original ?? doc)[phase]) return undefined;
      return previous?.length === list.length && list.every((row, i) => row === previous[i])
        ? previous
        : list;
    }
    const sources = { variables: source('variables'), preRequest: source('preRequest') };
    const state = { document: doc, sources, rows: next };
    cache?.set(cacheKey, state);
    setEdited(state);
    if (sources.variables !== doc.variables || sources.preRequest !== doc.preRequest)
      patch(sources);
  }

  function replace(index: number, item: Binding) {
    const next = [...current];
    next[index] = item;
    const row = item.row;
    if (
      index === next.length - 1 &&
      item.phase === 'variables' &&
      !row.name &&
      !row.value &&
      !row.description &&
      row.enabled !== false
    )
      next.pop();
    publish(next);
  }
  return {
    rows,
    edit: (i: number, fields: Partial<Row>) =>
      replace(i, { ...rows[i], row: { ...rows[i].row, ...fields } }),
    setPhase: (i: number, phase: Phase) => replace(i, { ...rows[i], phase }),
    remove: (i: number) => publish(current.filter((_, index) => i !== index)),
  };
}
