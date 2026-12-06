import type { TreeItem } from '../collections/model';

export type Choice = { path: string; name: string; method: string | null; selected: boolean };
export function requests(items: TreeItem[], scope: string): Choice[] {
  const result: Choice[] = [];
  function visit(nodes: TreeItem[]) {
    for (const n of nodes) {
      if (n.error) continue;
      if (n.kind === 'folder') visit(n.children);
      else if (!scope || n.path.startsWith(scope + '/'))
        result.push({ path: n.path, name: n.name, method: n.method, selected: true });
    }
  }
  visit(items);
  return result;
}
export function reorder(items: Choice[], from: string, to: string): Choice[] {
  const a = items.findIndex((i) => i.path === from);
  const b = items.findIndex((i) => i.path === to);
  if (a < 0 || b < 0 || a === b) return items;
  const result = items.slice();
  result.splice(b, 0, ...result.splice(a, 1));
  return result;
}
export type Dataset = { name: string; rows: Record<string, string>[] };
export type Failure = 'continue' | 'stopIteration' | 'stop';
export type Cell = {
  iteration: number;
  step: number;
  passed: boolean;
  elapsedMs: number;
  status: number | null;
  size: number;
  checks: { label: string; passed: boolean }[];
  extractionErrors: number;
};
export type Result = {
  id: string;
  timestamp: number;
  environment: string;
  requests: string[];
  iterations: number;
  cancelled: boolean;
  cells: Cell[];
};
export type Detail = { method: string; url: string; sent: string; received: string };
export type Message = { cell: Cell; detail: Detail | null; error: string | null };
export type Summary = Pick<Result, 'id' | 'timestamp'>;
export const cellId = (c: Pick<Cell, 'iteration' | 'step'>) => c.iteration + '/' + c.step;
export function stats(cells: Cell[]) {
  let sum = 0,
    max = 0,
    passed = 0;
  for (const c of cells) {
    sum += c.elapsedMs;
    max = Math.max(max, c.elapsedMs);
    if (c.passed) passed++;
  }
  return {
    count: cells.length,
    passed,
    failed: cells.length - passed,
    mean: Math.round(sum / (cells.length || 1)),
    max: Math.round(max),
  };
}
