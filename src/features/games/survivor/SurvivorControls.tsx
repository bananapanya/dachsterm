import { ABILITIES, EVOLUTIONS, WEAPONS, MAX_SLOTS } from './content';
import type { OwnedAbility, OwnedWeapon } from './types';
import { ItemArt } from './ItemArt';
import { tr } from '../../../lib/i18n';
const pads = [
  [-1, -1, '↖'],
  [0, -1, '↑'],
  [1, -1, '↗'],
  [-1, 0, '←'],
  [0, 0, 'P'],
  [1, 0, '→'],
  [-1, 1, '↙'],
  [0, 1, '↓'],
  [1, 1, '↘'],
] as const;

export function SurvivorLoadout({
  weapons,
  abilities,
}: {
  weapons: OwnedWeapon[];
  abilities: OwnedAbility[];
}) {
  const groups = [
    {
      label: tr('games.survivorGame.weapon'),
      items: weapons.map((w) => ({
        id: w.id,
        rank: w.rank,
        name:
          (w.evolved && Object.values(EVOLUTIONS).find((e) => e.weapon === w.id)?.name) ||
          WEAPONS[w.id].name,
      })),
    },
    {
      label: tr('games.survivorGame.sustainAbility'),
      items: abilities.map((a) => ({
        id: a.id,
        rank: a.rank,
        name: ABILITIES[a.id].name,
      })),
    },
  ];
  return (
    <div className="survivor-loadout" aria-label={tr('games.survivorGame.currentCombination')}>
      {groups.map((group) => (
        <div key={group.label}>
          <strong>
            {group.label} {group.items.length}/{MAX_SLOTS}
          </strong>
          {group.items.map((item) => (
            <span className="survivor-equipped" key={item.id}>
              <ItemArt item={item.id} />
              {item.name} <b>{item.rank}</b>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
export function SurvivorPad({
  playing,
  focus,
  pointers,
  pause,
}: {
  playing: boolean;
  focus: () => void;
  pointers: Map<number, readonly [number, number]>;
  pause: () => void;
}) {
  return (
    <div className="survivor-pad" aria-label={tr('games.survivorGame.8DirectionMovement')}>
      {pads.map(([x, y, label]) => (
        <button
          key={label}
          aria-label={
            x || y
              ? tr('games.survivorGame.movement', { label: label })
              : tr('games.survivorGame.pause')
          }
          disabled={!playing}
          onPointerDown={(e) => {
            if (!(x || y)) return;
            e.preventDefault();
            focus();
            e.currentTarget.setPointerCapture(e.pointerId);
            pointers.set(e.pointerId, [x, y]);
          }}
          onPointerUp={(e) => pointers.delete(e.pointerId)}
          onPointerCancel={(e) => pointers.delete(e.pointerId)}
          onLostPointerCapture={(e) => pointers.delete(e.pointerId)}
          onClick={() => {
            if (!x && !y) pause();
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
