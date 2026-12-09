import { GameArena } from './GameArena';
import { tr } from '../../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SnackScene, TreatShape } from './SnackScene';
import { SnackHud } from './SnackHud';
import './snack.css';
import {
  DACHS_HEIGHT,
  SNACK_SECONDS,
  SNACK_STREAK_BONUS,
  SNACK_STREAK_SIZE,
  newSnack,
  dashSnack,
  stepSnack,
  resizeSnack,
  type SnackInput,
  snackMotion,
} from './dachsEngines';
import { RoundControls, phaseText, useRound, useArenaWidth, useFrame } from './shared';

export function DachsSnackGame({ active }: { active: boolean }) {
  const [state, setState] = useState(newSnack);
  const { board, ...round } = useRound(active);
  const actualWidth = useArenaWidth(board);
  const width = Math.max(360, actualWidth);
  const [previousWidth, setPreviousWidth] = useState(600);
  if (previousWidth !== width) {
    setPreviousWidth(width);
    setState((s) => resizeSnack(s, previousWidth, width));
  }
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
  useFrame(playing, tick, 30);
  const dash = () => {
    if (!playing) return;
    const direction = { ...input.current };
    setState((s) => dashSnack(s, direction));
    board.current?.focus();
  };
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
  const restart = () => {
    clear();
    setState(newSnack(width));
  };
  const controls = <RoundControls round={round} over={state.over} restart={restart} />;
  return (
    <section
      className="game-layout snack-play"
      data-course={state.course}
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
      <GameArena ratio={width / DACHS_HEIGHT}>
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
            if (key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) dash();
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
          <SnackScene state={state} width={width} phase={round.phase}>
            {state.over || round.phase === 'ready' ? (
              <div className="game-actions">
                <button
                  onClick={() => {
                    if (state.over) restart();
                    round.start();
                  }}
                >
                  {tr(state.over ? 'games.shared.restart' : 'games.shared.startGame')}
                </button>
              </div>
            ) : (
              controls
            )}
          </SnackScene>
        </div>
      </GameArena>
      <div className="game-interface">
        <header className="game-metrics">
          <SnackHud
            course={state.course}
            progress={state.orderProgress}
            score={state.score}
            lives={state.lives}
            combo={state.combo}
            seconds={Math.ceil(SNACK_SECONDS - state.elapsed)}
          />
        </header>
        <aside className="game-tools">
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
            <button
              className="snack-dash"
              disabled={!playing || state.dashCooldown > 0}
              onMouseDown={(e) => e.preventDefault()}
              onClick={dash}
            >
              {state.dashCooldown > 0
                ? tr('games.snack.recharge', { seconds: Math.ceil(state.dashCooldown) })
                : tr('games.snack.dash')}
            </button>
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
        </aside>
        <footer className="game-footer">
          {playing && controls}
          <p className="game-status" role="status">
            {state.over && state.lives > 0
              ? tr('games.dachsGames.treatHuntingCompletedIn45')
              : phaseText(round.phase, state.over)}
          </p>
        </footer>
      </div>
    </section>
  );
}
