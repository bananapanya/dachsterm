import { LIMITS } from './content';
import type { SurvivorAttack, SurvivorRun } from './types';

type AttackSpawn<T = SurvivorAttack> = T extends SurvivorAttack ? Omit<T, 'id'> : never;
const pools = new WeakMap<SurvivorRun, Partial<Record<SurvivorAttack['kind'], SurvivorAttack[]>>>();

function poolFor(run: SurvivorRun, kind: SurvivorAttack['kind']) {
  let pool = pools.get(run);
  if (!pool) {
    pool = {};
    pools.set(run, pool);
  }
  return pool[kind] ?? (pool[kind] = []);
}

export function addAttack(run: SurvivorRun, data: AttackSpawn) {
  if (run.attacks.length >= LIMITS.attacks) return;
  const attack = Object.assign(poolFor(run, data.kind).pop() ?? {}, data, {
    id: run.nextAttackId++,
  }) as SurvivorAttack;
  run.attacks.push(attack);
}

export function recycleAttack(run: SurvivorRun, attack: SurvivorAttack) {
  poolFor(run, attack.kind).push(attack);
}
