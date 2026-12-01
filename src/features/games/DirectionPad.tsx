import { tr } from '../../lib/i18n';
import type { Direction } from './engines';

export function DirectionPad({
  move,
  verticalLabel = tr('games.directionPad.up'),
}: {
  move: (direction: Direction) => void;
  verticalLabel?: string;
}) {
  return (
    <div
      className="game-direction-pad"
      aria-label={tr('games.directionPad.directionControl')}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button aria-label={verticalLabel} onClick={() => move('up')}>
        ↑
      </button>
      <div>
        <button aria-label={tr('games.directionPad.moveLeft')} onClick={() => move('left')}>
          ←
        </button>
        <button aria-label={tr('games.directionPad.down')} onClick={() => move('down')}>
          ↓
        </button>
        <button aria-label={tr('games.directionPad.moveRight')} onClick={() => move('right')}>
          →
        </button>
      </div>
    </div>
  );
}
