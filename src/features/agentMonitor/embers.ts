/**
 * Embers that rise from a tank's surface while its session works, more of them the faster the
 * output tokens come, and the flash when a session starts working.
 */

/**
 * An ember: its column as a share of the width, its height as a share of the tank, its rise a
 * second, and where it is in its sway.
 */
export type Ember = { u: number; h: number; vh: number; sway: number };

/** Embers a second while a session works, before its output adds more. */
const WORKING_RATE = 3;
/** Output tokens a second that add one ember a second. */
const TOKENS_PER_EMBER = 10;
const MAX_RATE = 16;
/** Seconds the flash takes to fade. */
const GLOW_FADE = 0.5;

/**
 * The output rate after a reading: half the old rate and half what came since the last reading,
 * so a burst written at once spreads over a few readings and silence halves the rate each time.
 */
export function nextOutRate(rate: number, added: number, seconds: number) {
  const now = seconds > 0 ? Math.max(0, added) / seconds : 0;
  return rate * 0.5 + now * 0.5;
}

/**
 * Embers a second for a session: three while it works, then one more for every 10 output tokens
 * a second, at most 16. A session that stopped keeps the embers its last output still owes until
 * they fall under one a second.
 */
export function emberRate(outRate: number, working: boolean) {
  const rate = Math.min(MAX_RATE, (working ? WORKING_RATE : 0) + outRate / TOKENS_PER_EMBER);
  return rate < 1 ? 0 : rate;
}

/** How bright the start flash still is, 1 when it starts and 0 after half a second. */
export function glowOf(clock: number, since: number) {
  if (since < 0 || clock < since) return 0;
  return Math.max(0, 1 - (clock - since) / GLOW_FADE);
}

/**
 * Moves the embers by `dt`, lets new ones out of the surface at `level` (the tank's level, 0 to
 * 1) at `rate` a second, and drops the ones that left the top. `owed` carries the part of an
 * ember not yet let out to the next step; the new value is returned with the embers.
 */
export function stepEmbers(
  embers: readonly Ember[],
  owed: number,
  dt: number,
  level: number,
  rate: number,
  random: () => number,
): { embers: Ember[]; owed: number } {
  const next: Ember[] = [];
  for (const e of embers) {
    const h = e.h + e.vh * dt;
    const sway = e.sway + dt * 3;
    const u = Math.max(0, Math.min(1, e.u + Math.sin(sway) * 0.04 * dt));
    if (h <= 1.05) next.push({ ...e, u, h, sway });
  }
  let due = rate > 0 ? owed + rate * dt : 0;
  while (due >= 1) {
    due -= 1;
    next.push({
      u: 0.05 + random() * 0.9,
      h: Math.min(1, level),
      vh: 0.18 + random() * 0.17,
      sway: random() * 6.28,
    });
  }
  return { embers: next, owed: due };
}
