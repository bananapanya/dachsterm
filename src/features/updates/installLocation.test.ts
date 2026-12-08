// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ignore, isIgnored, locationKey } from './installLocation';

describe('install location answers', () => {
  afterEach(() => localStorage.clear());

  it('treats every translocated copy as one place', () => {
    const first = '/private/var/folders/x/T/AppTranslocation/1111/d/DachsTerm.app';
    const second = '/private/var/folders/y/T/AppTranslocation/2222/d/DachsTerm.app';
    expect(locationKey(first)).toBe(locationKey(second));
    ignore(first);
    expect(isIgnored(second)).toBe(true);
  });

  it('remembers other places one by one', () => {
    ignore('/Users/me/Desktop/DachsTerm.app');
    expect(isIgnored('/Users/me/Desktop/DachsTerm.app')).toBe(true);
    expect(isIgnored('/Volumes/DachsTerm/DachsTerm.app')).toBe(false);
  });

  it('ignores stored values that are not a list of places', () => {
    localStorage.setItem('dachsterm.installLocation.ignored', '{"a":1}');
    expect(isIgnored('/Users/me/Desktop/DachsTerm.app')).toBe(false);
    localStorage.setItem('dachsterm.installLocation.ignored', 'not json');
    expect(isIgnored('/Users/me/Desktop/DachsTerm.app')).toBe(false);
  });
});
