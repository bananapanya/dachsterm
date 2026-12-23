import { describe, expect, it } from 'vitest';
import { switchBody } from './bodySwitch';

describe('choosing another body kind', () => {
  it('keeps text between JSON, XML and text and restores each other kind on return', () => {
    const memory = new Map<string, unknown>();
    const json = { type: 'json' as const, text: '{"a":1}', schema: { type: 'object' } };
    expect(switchBody(memory, json, 'text')).toEqual({ ...json, type: 'text' });
    const none = switchBody(memory, json, 'none');
    expect(none).toEqual({ type: 'none' });
    const form = switchBody(memory, none, 'form');
    expect(form).toEqual({ type: 'form' });
    const filled = { ...form, rows: [{ name: 'a', value: '1' }] };
    expect(switchBody(memory, filled, 'xml')).toEqual({ ...json, type: 'xml' });
    expect(switchBody(memory, json, 'form')).toEqual(filled);
    expect(switchBody(null, json, 'form')).toEqual({ type: 'form' });
  });
});
