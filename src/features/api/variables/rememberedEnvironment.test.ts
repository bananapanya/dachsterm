// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { rememberEnvironment, rememberedEnvironments, restorable } from './rememberedEnvironment';

describe('the environment chosen for a collection', () => {
  beforeEach(() => localStorage.clear());
  it('is remembered per collection, forgotten when cleared and ignores damaged storage', () => {
    rememberEnvironment('/a', 'dev');
    rememberEnvironment('/b', 'stage');
    rememberEnvironment('/a', '');
    expect([...rememberedEnvironments()]).toEqual([['/b', 'stage']]);
    localStorage.setItem('dachsterm.api.environments', '{"x":1,"y":"ok"');
    expect(rememberedEnvironments().size).toBe(0);
    localStorage.setItem('dachsterm.api.environments', '{"x":1,"y":"ok"}');
    expect([...rememberedEnvironments()]).toEqual([['y', 'ok']]);
  });
  it('comes back only when it still exists and is not production', () => {
    const environments = [{ name: 'dev' }, { name: 'live', production: true }];
    expect(restorable('dev', environments)).toBe('dev');
    expect(restorable('live', environments)).toBe('');
    expect(restorable('gone', environments)).toBe('');
    expect(restorable(undefined, environments)).toBe('');
  });
});
