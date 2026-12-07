import type { CheckVerdict } from '../../../src/features/api/response/types';
import type { CheckRule } from '../../../src/features/api/request/model';

// The browser fixture supplies the same IPC fields as the four fixed status,
// time, size and HEX samples. Other rule evaluation is covered by Rust tests.
export function checkSample(rules: CheckRule[], values: Record<string, string>) {
  return rules.map(({ label, target, selector, op, expected }) => {
    const actual = values[target];
    if (actual === undefined || (op !== 'eq' && op !== 'lt')) {
      throw new Error('Unsupported check in browser fixture: ' + target + '/' + op);
    }
    return {
      label: label || target,
      passed: op === 'eq' ? actual === expected : Number(actual) < Number(expected),
      detail: { target, selector, op, expected, actual, state: 'value' as const },
    };
  });
}

export const historicalChecks: CheckVerdict[] = [
  { label: 'Legacy check', passed: true },
  {
    label: 'No optional header',
    passed: true,
    detail: { target: 'header', selector: 'X-Optional', op: 'missing', state: 'missing' },
  },
  {
    label: 'Empty value',
    passed: true,
    detail: { target: 'body', selector: '', op: 'eq', expected: '', actual: '', state: 'value' },
  },
  {
    label: 'Private response',
    passed: false,
    detail: { target: 'body', selector: '', op: 'eq', expected: '••••', state: 'masked' },
  },
  { label: 'receiptId', kind: 'extraction', passed: false },
];
