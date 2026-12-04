import { richText, tr } from '../../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SnackScene, TreatShape } from './SnackScene';
import './snack.css';
import {
  SNACK_SECONDS,
  SNACK_STREAK_BONUS,
  SNACK_STREAK_SIZE,
  newSnack,
  stepSnack,
  resizeSnack,
  type SnackInput,
  snackMotion,
} from './dachsEngines';
import {
  RoundControls,
  Stats,
  phaseText,
  useBest,
  useRound,
  useBoardWidth,
  useFrame,
} from './shared';

export function DachsSnackGame({ active }: { active: boolean }) {
  const [state, setState] = useState(newSnack);
  const { board, ...round } = useRound(active);
  const actualWidth = useBoardWidth(board);
  const width = Math.max(360, actualWidth);
  const [previousWidth, setPreviousWidth] = useState(600);
  if (previousWidth !== width) {
    setPreviousWidth(width);
    setState((s) => resizeSnack(s, previousWidth, width));
  }
  const best = useBest('snack', state.score);
  const streakProgress = state.combo % SNACK_STREAK_SIZE;
  const playing = active && round.phase === 'playing' && !state.over;
  const input = useRef<SnackInput>({ direction: 0, target: null });
  const held = useRef(new Set<string>());
  const pointers = useRef(new Map<number, number>());
  const clear = useCallback(() => {
    input.current = { direction: 0, target: null };
    held.current.clear();
    pointers.current.clear();
  }, []);
  useEffect(() => {
    if (!playing) clear();
  }, [playing, clear]);
  useEffect(clear, [width, clear]);
  const tick = useCallback(
    (dt: number) => {
      // Keep React's updater pure when StrictMode replays it.
      const entropy = [Math.random(), Math.random(), Math.random()];
      const frameInput = { ...input.current };
      setState((s) => {
        let index = 0;
        return stepSnack(s, dt, width, frameInput, () => entropy[index++ % entropy.length]);
      });
    },
    [width],
  );
  useFrame(playing, tick);
  const keys = () => {
    input.current.direction =
      Number(
        held.current.has('ArrowRight') ||
          held.current.has('d') ||
          [...pointers.current.values()].includes(1),
      ) -
      Number(
        held.current.has('ArrowLeft') ||
          held.current.has('a') ||
          [...pointers.current.values()].includes(-1),
      );
    input.current.target = null;
  };
  const pointerX = (clientX: number) => {
    const rect = board.current!.getBoundingClientRect();
    return ((clientX - rect.left - board.current!.clientLeft) / board.current!.clientWidth) * width;
  };
  return (
    <section
      className="game-play dachs-play snack-play"
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          clear();
          round.pause();
        }
      }}
      onKeyUp={(e) => {
        const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        if (['ArrowLeft', 'ArrowRight', 'a', 'd'].includes(key)) {
          e.stopPropagation();
          held.current.delete(key);
          keys();
        }
      }}
    >
      <div className="snack-heading">
        <span>{tr('games.dachsGames.littleGardensTreatTime')}</span>
        <span>
          {state.elapsed < 15
            ? tr('games.dachsGames.01SnackSip')
            : state.elapsed < 30
              ? tr('games.dachsGames.02SnackShower')
              : tr('games.dachsGames.03FinalBite')}
        </span>
      </div>
      <Stats score={state.score} best={best}>
        <div>
          <span>{tr('games.dachsGames.remainingTime')}</span>
          <strong data-testid="snack-time">
            {richText('games.dachsGames.seconds', {
              value1: Math.ceil(SNACK_SECONDS - state.elapsed),
            })}
          </strong>
        </div>
        <div>
          <span>{tr('games.dachsGames.lives')}</span>
          <strong
            data-testid="snack-lives"
            aria-label={tr('games.dachsGames.lives3', { lives: state.lives })}
          >
            {'♥'.repeat(state.lives)}
            {'♡'.repeat(3 - state.lives)}
          </strong>
        </div>
        <div>
          <span>{tr('games.dachsGames.eatInARow')}</span>
          <strong data-testid="snack-combo">
            {richText('games.dachsGames.value', { combo: state.combo })}
          </strong>
        </div>
      </Stats>
      <div
        className="snack-clock"
        role="progressbar"
        aria-label={tr('games.dachsGames.remainingTreatTime')}
        aria-valuemin={0}
        aria-valuemax={45}
        aria-valuenow={Math.ceil(SNACK_SECONDS - state.elapsed)}
      >
        <span style={{ width: `${100 * (1 - state.elapsed / SNACK_SECONDS)}%` }} />
      </div>
      <div
        ref={board}
        className="game-board dachs-board snack-board"
        data-x={Math.round(state.x)}
        data-motion={snackMotion(state)}
        data-facing={state.facing}
        tabIndex={0}
        role="group"
        aria-label={tr('games.dachsGames.dachssTreatTimeGameBoard')}
        onBlur={clear}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
          const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
          if (['ArrowLeft', 'ArrowRight', 'a', 'd'].includes(key)) {
            e.preventDefault();
            e.stopPropagation();
            if (playing) {
              held.current.add(key);
              keys();
            }
          }
          if (key === 'p') {
            e.preventDefault();
            e.stopPropagation();
            clear();
            round.pause();
          }
        }}
        onPointerDown={(e) => {
          board.current?.focus();
          if (!playing) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          input.current.target = pointerX(e.clientX);
          input.current.direction = 0;
        }}
        onPointerMove={(e) => {
          if (playing && e.currentTarget.hasPointerCapture(e.pointerId))
            input.current.target = pointerX(e.clientX);
        }}
        onPointerCancel={clear}
      >
        <SnackScene state={state} width={width} phase={round.phase} />
      </div>
      <div className="snack-legend" aria-label={tr('games.dachsGames.treatRules')}>
        {(['bone', 'star', 'onion'] as const).map((kind) => (
          <span key={kind}>
            <svg viewBox="-25 -26 50 50" aria-hidden="true">
              <TreatShape kind={kind} />
            </svg>
            {kind === 'bone'
              ? tr('games.dachsGames.treat10')
              : kind === 'star'
                ? tr('games.dachsGames.star30')
                : tr('games.dachsGames.avoidTheOnion')}
          </span>
        ))}
        <span className="snack-streak">
          <span aria-hidden="true">
            {Array.from({ length: SNACK_STREAK_SIZE }, (_, i) => (
              <i key={i} className={i < streakProgress ? 'filled' : undefined} />
            ))}
          </span>
          {round.phase === 'ready' || state.over
            ? tr('games.dachsGames.streakRule', {
                count: SNACK_STREAK_SIZE,
                bonus: SNACK_STREAK_BONUS,
              })
            : tr('games.dachsGames.untilBonus', {
                count: SNACK_STREAK_SIZE - streakProgress,
                bonus: SNACK_STREAK_BONUS,
              })}
        </span>
      </div>
      <p className="dachs-help">
        {tr('games.dachsGames.moveWithADDrag')}
        <br />
        {tr('games.dachsGames.forgottenTreatsDontDeductPoints')}
      </p>
      <div className="game-actions dachs-touch-controls">
        {([-1, 1] as const).map((direction) => (
          <button
            key={direction}
            disabled={!playing}
            aria-label={
              direction < 0 ? tr('games.dachsGames.moveLeft') : tr('games.dachsGames.moveRight')
            }
            onPointerDown={(e) => {
              e.preventDefault();
              board.current?.focus();
              e.currentTarget.setPointerCapture(e.pointerId);
              pointers.current.set(e.pointerId, direction);
              keys();
            }}
            onPointerUp={(e) => {
              pointers.current.delete(e.pointerId);
              keys();
            }}
            onPointerCancel={(e) => {
              pointers.current.delete(e.pointerId);
              keys();
            }}
            onLostPointerCapture={(e) => {
              pointers.current.delete(e.pointerId);
              keys();
            }}
            onClick={(e) => {
              if (e.detail === 0 && playing) {
                setState((s) => stepSnack(s, 0.05, width, { direction, target: null }));
                board.current?.focus();
              }
            }}
          >
            {direction < 0 ? tr('games.dachsGames.left') : tr('games.dachsGames.right')}
          </button>
        ))}
      </div>
      <p className="game-status" role="status">
        {state.over && state.lives > 0
          ? tr('games.dachsGames.treatHuntingCompletedIn45')
          : phaseText(round.phase, state.over)}
      </p>
      <RoundControls
        round={round}
        over={state.over}
        restart={() => {
          clear();
          setState(newSnack(width));
        }}
      />
    </section>
  );
}
