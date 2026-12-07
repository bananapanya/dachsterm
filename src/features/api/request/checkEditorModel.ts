import { checkOps, checkTargets, type CheckRule, type RequestData } from './model';

export type Target = CheckRule['target'];
export type Operator = CheckRule['op'];

const defaults: Record<Target, Operator> = {
  status: 'eq',
  time: 'lte',
  size: 'lte',
  body: 'contains',
  header: 'exists',
  jsonPath: 'exists',
  xPath: 'exists',
  field: 'exists',
  hex: 'eq',
  schema: 'eq',
};

export function newCheck(target: Target): CheckRule {
  return { target, op: defaults[target], selector: '', expected: '', label: '' };
}

export function availableTargets(doc: RequestData) {
  const tcp = doc.method === 'TCP';
  return checkTargets.filter((target) => {
    if (target === 'schema') return !tcp && !!Object.keys(doc.responseSchemas ?? {}).length;
    if (target === 'field' || target === 'hex') return tcp;
    return !tcp || (target !== 'status' && target !== 'header');
  });
}

export function needsSelector(target: Target) {
  return ['header', 'jsonPath', 'xPath', 'field', 'hex'].includes(target);
}

export function needsExpected(rule: CheckRule) {
  return rule.target !== 'schema' && rule.op !== 'exists' && rule.op !== 'missing';
}

function numericTarget(target: Target) {
  return target === 'status' || target === 'time' || target === 'size';
}

export function configured(rule: CheckRule): rule is CheckRule {
  if (needsSelector(rule.target) && !rule.selector.trim()) return false;
  if (!needsExpected(rule) || rule.expected !== '') return true;
  // An explicitly chosen string equality can test an empty value. Even a
  // one-byte HEX slice, on the other hand, has at least two digits.
  return (
    (rule.op === 'eq' || rule.op === 'ne') && !numericTarget(rule.target) && rule.target !== 'hex'
  );
}

const numbers: Operator[] = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'range'];
const text: Operator[] = ['contains', 'eq', 'ne', 'regex', 'lengthGt', 'exists', 'missing'];
const values: Operator[] = ['exists', 'missing', 'eq', 'ne', 'contains', 'regex', 'lengthGt'];

export function operators(rule: CheckRule) {
  const preferred = numericTarget(rule.target)
    ? numbers
    : rule.target === 'body' || rule.target === 'hex'
      ? text
      : values;
  return { preferred, other: checkOps.filter((op) => !preferred.includes(op)) };
}

export function expectedExample({ target, op }: CheckRule) {
  if (op === 'range') return target === 'status' ? '200..299' : '0..100';
  if (op === 'lengthGt') return '0';
  if (op === 'regex') return '^OK$';
  if (target === 'time') return '500';
  if (target === 'size') return '1024';
  if (target === 'status') return '200';
  if (target === 'hex') return '504F4E47';
  if (target === 'header') return 'application/json';
  return 'OK';
}
