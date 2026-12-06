import { privateField, type Row } from './model';

const mask = '••••';
const visibleValue = (row: Row) => (row.value && privateField(row.name) ? mask : row.value);

export function bulkText(rows: Row[]) {
  return rows
    .map((row) => {
      const value = visibleValue(row);
      // A JSON pair can represent keys containing separators and values spanning multiple lines.
      if (/[:=\r\n]/.test(row.name) || row.name.trim() !== row.name || /[\r\n]/.test(value)) {
        return JSON.stringify([row.name, value]);
      }
      return row.name + ': ' + value;
    })
    .join('\n');
}

function readLine(line: string): Row | null {
  if (line.trimStart().startsWith('[')) {
    try {
      const pair: unknown = JSON.parse(line);
      if (
        Array.isArray(pair) &&
        pair.length === 2 &&
        pair.every((field) => typeof field === 'string')
      ) {
        return { name: pair[0], value: pair[1] };
      }
    } catch {
      /* Bracketed parameter names also use the ordinary key/value format. */
    }
  }
  const separator = line.search(/[:=]/);
  if (separator < 0) return null;
  const value = line.slice(separator + 1);
  return {
    name: line.slice(0, separator).trim(),
    value: value.startsWith(' ') ? value.slice(1) : value,
  };
}

export function parseBulkRows(
  text: string,
  original: Row[],
  header: boolean,
): { rows: Row[] } | { line: number } {
  const rows: Row[] = [];
  const lines = text.split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const row = readLine(lines[i]);
    if (!row) return { line: i + 1 };
    rows.push(row);
  }
  const keyOf = (row: Row) => (header ? row.name.toLowerCase() : row.name);
  const used = new Set<number>();
  const sources: (number | undefined)[] = Array.from({ length: rows.length });
  // Match unchanged duplicate values before assigning metadata to edited occurrences.
  function match(key: (row: Row) => string) {
    const candidates = new Map<string, number[]>();
    for (let i = original.length - 1; i >= 0; i--) {
      if (used.has(i)) continue;
      const id = key(original[i]);
      const list = candidates.get(id);
      if (list) list.push(i);
      else candidates.set(id, [i]);
    }
    rows.forEach((row, i) => {
      if (sources[i] !== undefined) return;
      const source = candidates.get(key(row))?.pop();
      if (source !== undefined) {
        sources[i] = source;
        used.add(source);
      }
    });
  }
  match((row) => JSON.stringify([keyOf(row), visibleValue(row)]));
  match(keyOf);
  return {
    rows: rows.map((row, i) => {
      const source =
        sources[i] ?? (original.length === rows.length && !used.has(i) ? i : undefined);
      if (source === undefined) return row;
      const prior = original[source];
      const restoreSecret =
        row.value === mask && keyOf(prior) === keyOf(row) && privateField(row.name);
      return { ...prior, ...row, value: restoreSecret ? prior.value : row.value };
    }),
  };
}
