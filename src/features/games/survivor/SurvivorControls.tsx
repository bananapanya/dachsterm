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
  weapons: string[];
  abilities: string[];
}) {
  return (
    <div className="survivor-loadout" aria-label={tr('games.survivorGame.currentCombination')}>
      <div>
        <strong>{tr('games.survivorGame.weapon')}</strong>
        {Array.from({ length: 4 }, (_, i) => (
          <span key={i}>{weapons[i] ?? tr('games.survivorGame.emptySlot')}</span>
        ))}
      </div>
      <div>
        <strong>{tr('games.survivorGame.sustainAbility')}</strong>
        {Array.from({ length: 4 }, (_, i) => (
          <span key={i}>{abilities[i] ?? tr('games.survivorGame.emptySlot')}</span>
        ))}
      </div>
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
