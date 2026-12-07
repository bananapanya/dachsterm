export const checkTargets = [
  'status',
  'time',
  'header',
  'jsonPath',
  'xPath',
  'body',
  'size',
  'field',
  'hex',
  'schema',
] as const;
export const checkOps = [
  'eq',
  'ne',
  'contains',
  'regex',
  'exists',
  'missing',
  'gt',
  'gte',
  'lt',
  'lte',
  'range',
  'lengthGt',
] as const;
export type CheckRule = {
  target: (typeof checkTargets)[number];
  selector: string;
  op: (typeof checkOps)[number];
  expected: string;
  label: string;
};

export function checkLimit(method: string) {
  return method === 'TCP' ? 128 : 256;
}

export function sameCheck(a: CheckRule, b: CheckRule) {
  return (
    a.target === b.target && a.selector === b.selector && a.op === b.op && a.expected === b.expected
  );
}

function invalidField(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const rule = value as Record<string, unknown>;
  if (!checkTargets.some((target) => target === rule.target)) return '.target';
  if (!checkOps.some((op) => op === rule.op)) return '.op';
  for (const field of ['label', 'selector']) {
    if (rule[field] !== undefined && typeof rule[field] !== 'string') return '.' + field;
  }
  if (typeof rule.expected === 'string') return null;
  if (
    rule.expected === undefined &&
    (rule.op === 'exists' || rule.op === 'missing' || rule.target === 'schema')
  )
    return null;
  return '.expected';
}

export function invalidCheckPath(checks: unknown): string | null {
  if (checks == null) return null;
  if (!Array.isArray(checks) || checks.length > 256) return 'checks';
  for (const [index, rule] of checks.entries()) {
    const field = invalidField(rule);
    if (field !== null) return 'checks[' + index + ']' + field;
  }
  return null;
}

export function normalizeCheckRules(checks: CheckRule[] | undefined): CheckRule[] | undefined {
  if (
    !checks?.some(
      (r) => r.label === undefined || r.selector === undefined || r.expected === undefined,
    )
  )
    return checks;
  return checks.map((r) => ({
    ...r,
    label: r.label ?? '',
    selector: r.selector ?? '',
    expected: r.expected ?? '',
  }));
}
