import type { Grid } from './grid';
import { hash } from './rain';
import type { Actor, Scene } from './scene';

/** Two sessions on screen editing the same file. */
export type Clash = { left: Actor; right: Actor };

/** The pairs of characters whose sessions edit the same file, left one first. */
export function clashesOf(scene: Scene): Clash[] {
  const byKey = new Map(scene.actors.map((a) => [a.key, a]));
  const pairs: Clash[] = [];
  const seen = new Set<string>();
  for (const conflict of scene.snapshot?.conflicts ?? []) {
    if (conflict.kind !== 'sameFile') continue;
    const actors = conflict.sessions.map((k) => byKey.get(k)).filter((a): a is Actor => !!a);
    for (let i = 0; i < actors.length; i++)
      for (let j = i + 1; j < actors.length; j++) {
        const [a, b] =
          (actors[i].x ?? 0) <= (actors[j].x ?? 0)
            ? [actors[i], actors[j]]
            : [actors[j], actors[i]];
        const key = `${a.key}|${b.key}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ left: a, right: b });
      }
  }
  return pairs;
}

/** Where each clashing character looks: toward the other. */
export function glaresOf(clashes: readonly Clash[]) {
  const glare = new Map<Actor, -1 | 1>();
  for (const { left, right } of clashes) {
    glare.set(left, 1);
    glare.set(right, -1);
  }
  return glare;
}

/** A flickering bolt between two characters at height `y`, from `x0` to `x1` in pixels. */
export function drawSpark(grid: Grid, x0: number, x1: number, y: number, t: number, seed: number) {
  const frame = Math.floor(t * 14);
  if (frame % 5 === 0) return;
  const { g, palette: p } = grid;
  const steps = Math.max(3, Math.round((x1 - x0) / 9));
  g.strokeStyle = p.warning;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(x0, y);
  for (let i = 1; i < steps; i++) {
    const jitter = (hash(seed, i, frame) - 0.5) * grid.ch * 0.7;
    g.lineTo(x0 + ((x1 - x0) * i) / steps, y + jitter);
  }
  g.lineTo(x1, y);
  g.stroke();
}
