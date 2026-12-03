import type { AbilityId, EvolutionId, WeaponId } from './types';
import type { UnlockId, UpgradeId } from './profile';
import './itemArt.css';

type Item = WeaponId | AbilityId | EvolutionId | UnlockId | UpgradeId | 'heal';
const tiles: Record<Item, number> = {
  hp: 0,
  heart: 0,
  heal: 0,
  attack: 1,
  bite: 1,
  fangs: 1,
  'king-bite': 1,
  pickup: 2,
  nose: 2,
  gold: 3,
  luck: 3,
  trail: 4,
  acorn: 5,
  reroll: 6,
  boomerang: 7,
  'golden-bone': 7,
  wave: 8,
  'lion-roar': 8,
  orbit: 9,
  spark: 10,
  'storm-crown': 10,
  quill: 11,
  'gale-wings': 11,
  tail: 12,
  fur: 13,
  feet: 14,
  wisdom: 15,
};

export function ItemArt({ item }: { item: Item }) {
  const tile = tiles[item];
  return (
    <span
      aria-hidden="true"
      className="survivor-item-art"
      style={{
        backgroundPosition: `${((tile % 4) * 100) / 3}% ${(Math.floor(tile / 4) * 100) / 3}%`,
      }}
    />
  );
}
