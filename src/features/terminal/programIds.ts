/**
 * The ID rule of the program status protocol (OSC 7501): up to eight `/`-separated segments of
 * letters, digits and `_.+-`. Subagent reports from hooks follow it too (AC.8).
 */
export function validId(id: string) {
  if (id.length > 128) return false;
  const segments = id.split('/');
  return segments.length <= 8 && segments.every((s) => /^[A-Za-z0-9_.+-]{1,32}$/.test(s));
}
