import { LIMITS, type weaponParameters } from './content';
import { addAttack } from './attackPool';
import { distanceSquared } from './geometry';
import type { EnemyGrid } from './spatial';
import type { Point, SurvivorEnemy, SurvivorRun } from './types';

export const QUILL_SPEED = 540;
type Parameters = ReturnType<typeof weaponParameters>;

export function castQuills(run: SurvivorRun, aim: Point, p: Parameters) {
  const heading = Math.atan2(aim.y, aim.x);
  for (let i = 0; i < p.count; i++) {
    const angle = heading + (i - (p.count - 1) / 2) * 0.14;
    addAttack(run, {
      kind: 'quill',
      x: run.player.x,
      y: run.player.y,
      damage: p.damage,
      radius: p.radius,
      hitIds: [],
      endTick: run.tick + 59,
      direction: { x: Math.cos(angle), y: Math.sin(angle) },
    });
  }
}

export function castSpark(run: SurvivorRun, grid: EnemyGrid, first: SurvivorEnemy, p: Parameters) {
  if (run.attacks.length >= LIMITS.attacks) return;
  const nodes: Point[] = [{ x: run.player.x, y: run.player.y }];
  const hitIds: number[] = [];
  let target: SurvivorEnemy | undefined = first;
  while (target && hitIds.length < p.count) {
    const origin: Point = { x: target.x, y: target.y };
    nodes.push(origin);
    hitIds.push(target.id);
    target.lastHitTick = run.tick;
    target.hp = Math.max(0, target.hp - p.damage);
    target = undefined;
    let closest = p.radius ** 2;
    grid.visit(origin.x, origin.y, p.radius, (candidate) => {
      if (candidate.hp <= 0 || hitIds.includes(candidate.id)) return;
      const d = distanceSquared(origin, candidate);
      if (d < closest || (d === closest && (!target || candidate.id < target.id))) {
        closest = d;
        target = candidate;
      }
    });
  }
  // Copy hit positions: a killed enemy can be recycled before the arc finishes drawing.
  addAttack(run, {
    kind: 'spark',
    ...nodes[0],
    nodes,
    hitIds,
    damage: p.damage,
    radius: p.radius,
    endTick: run.tick + 12,
  });
}
