import { describe, expect, it } from 'vitest';
import type { CheckRow, Outcome } from './portCheck';
import { rowOffers } from './rowOffers';
import type { Source } from '../../lib/sourceLink';

const row = (outcome: Outcome, method: CheckRow['method'] = 'direct'): CheckRow => ({
  host: '10.0.0.5',
  port: 80,
  outcome,
  detail: null,
  method,
  at: 0,
});
const local: Source = { kind: 'local' };
const remote: Source = { kind: 'remote', connectionId: 'link-1' };

describe('what a port check row offers', () => {
  it('traces the route of every result that is not open', () => {
    const blocked: Outcome[] = [
      'closed',
      'noResponse',
      'unreachable',
      'unknown',
      'closedOrUnreachable',
      'closedOrNoResponse',
    ];
    for (const outcome of blocked)
      expect(rowOffers(row(outcome), local, local, false)).toEqual({ trace: true, forward: null });
    expect(rowOffers(row('open'), local, local, false).trace).toBe(false);
    // A list left from before this screen knew where it was checked from.
    expect(rowOffers(row('closed'), null, local, false).trace).toBe(false);
    // The trace itself says the source has changed, so the row still leads to it.
    expect(rowOffers(row('closed'), remote, local, false).trace).toBe(true);
  });

  it('opens an open port on this PC only from the session it was checked from', () => {
    expect(rowOffers(row('open'), remote, remote, true).forward).toBe('ready');
    expect(rowOffers(row('open'), local, local, true).forward).toBeNull();
    expect(rowOffers(row('closed'), remote, remote, true).forward).toBeNull();
    // The source changed, or its link ended, after the check.
    expect(rowOffers(row('open'), remote, local, true).forward).toBeNull();
    expect(rowOffers(row('open'), remote, null, true).forward).toBeNull();
    const again: Source = { kind: 'remote', connectionId: 'link-2' };
    expect(rowOffers(row('open'), remote, again, true).forward).toBeNull();
  });

  it('says why an open port cannot be opened', () => {
    expect(rowOffers(row('open'), remote, remote, false).forward).toBe('noTerminal');
    expect(rowOffers(row('open', 'bash'), remote, remote, true).forward).toBe('forbidden');
    expect(rowOffers(row('open', 'nc'), remote, remote, false).forward).toBe('forbidden');
  });
});
