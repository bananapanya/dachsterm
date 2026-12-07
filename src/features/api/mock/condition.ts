import type { Condition } from './model';

/** What a condition looks at. The saved form is one string, such as `query.page` or `body $.id`. */
export const fieldSources = [
  'query',
  'header',
  'path',
  'cookie',
  'json',
  'xml',
  'body',
  'method',
  'count',
  'remote',
  'state',
  'variable',
] as const;
export type FieldSource = (typeof fieldSources)[number];
export const operators = [
  'eq',
  'ne',
  'contains',
  'starts',
  'regex',
  'exists',
  'missing',
  'gt',
  'lt',
  'range',
  'oneOf',
] as const;
export type Operator = (typeof operators)[number];

const whole = ['body', 'method', 'count', 'remote'] as const;
const isWhole = (field: string): field is (typeof whole)[number] =>
  (whole as readonly string[]).includes(field);
export const needsName = (source: FieldSource) => !isWhole(source);
export const needsValue = (op: string) => op !== 'exists' && op !== 'missing';

export function parseField(field: string): { source: FieldSource; name: string } {
  const key = field.replace(/^request\./, '');
  const named = /^(query|header|path|cookie|state)\.(.*)$/.exec(key);
  if (named) return { source: named[1] as FieldSource, name: named[2] };
  if (key.startsWith('body ')) {
    const name = key.slice('body '.length);
    return { source: name.startsWith('$') ? 'json' : 'xml', name };
  }
  return isWhole(key) ? { source: key, name: '' } : { source: 'variable', name: field };
}

export function formatField(source: FieldSource, name: string): string {
  if (isWhole(source)) return source;
  if (source === 'variable') return name;
  if (source === 'json') return 'body ' + (name.startsWith('$') ? name : '$' + name);
  // A leading `$` is what makes a body expression JSON.
  if (source === 'xml') return 'body ' + name.replace(/^\$+/, '');
  return source + '.' + name;
}

/** Another source, keeping the name where both name a field the same way. */
export function changeSource(field: string, source: FieldSource): string {
  const from = parseField(field);
  const plain = (s: FieldSource) => needsName(s) && s !== 'json' && s !== 'xml';
  if (plain(source) && plain(from.source)) return formatField(source, from.name);
  return formatField(source, source === 'json' ? '$.' : source === 'xml' ? '//' : '');
}

export const pathVariables = (path: string) =>
  path
    .split('/')
    .filter((part) => part.length > 1 && part.startsWith(':'))
    .map((part) => part.slice(1));

/** The condition a new conditional response starts with. */
export function firstCondition(path: string): Condition {
  const variable = pathVariables(path)[0];
  return { field: variable ? 'path.' + variable : 'query.', op: 'eq', value: '' };
}
