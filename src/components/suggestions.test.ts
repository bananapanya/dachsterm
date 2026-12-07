import { expect, it } from 'vitest';
import { matchSuggestions } from './suggestions';

const statuses = [{ value: '200', hint: 'OK' }, { value: '404', hint: 'Not Found' }, '418'];

it('offers everything before anything is typed', () => {
  expect(matchSuggestions(statuses, '').map((s) => s.value)).toEqual(['200', '404', '418']);
});
it('finds a choice by its value or its description, ignoring case', () => {
  expect(matchSuggestions(statuses, '4').map((s) => s.value)).toEqual(['404', '418']);
  expect(matchSuggestions(statuses, 'not f').map((s) => s.value)).toEqual(['404']);
});
it('offers nothing when the only match is already typed', () => {
  expect(matchSuggestions(statuses, '404')).toEqual([]);
});
