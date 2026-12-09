import { GameArena } from './GameArena';
import { tr } from '../../lib/i18n';
import { useRef, useState, type CSSProperties } from 'react';
import { newTiles, moveTiles } from './tiles';
import type { Direction } from './engines';
import { directions, useBoardSwipe } from './classicControls';
import { DirectionPad } from './DirectionPad';
import { Stats, useBest } from './shared';
function tileClass(value: number) {
  return `tile-face tile-${value ? Math.min(Math.log2(value), 8) : 0}`;
}

export function TilesGame() {
  const [state, setState] = useState(newTiles);
  const board = useRef<HTMLDivElement>(null);
  const best = useBest('tiles', state.score);
  const move = (direction: Direction) => {
    setState((s) => moveTiles(s, direction));
    board.current?.focus();
  };
  const swipe = useBoardSwipe(move);
  return (
    <section className="game-layout classic-play">
      <GameArena>
        <div
          {...swipe}
          ref={board}
          className="game-board tiles-board"
          tabIndex={0}
          role="group"
          aria-label={tr('games.gamePane.2048GameBoard')}
          onKeyDown={(e) => {
            if (
              e.target === e.currentTarget &&
              directions[e.key] &&
              !e.ctrlKey &&
              !e.metaKey &&
              !e.altKey
            ) {
              e.preventDefault();
              e.stopPropagation();
              move(directions[e.key]);
            }
          }}
        >
          {state.cells.map((n, i) => {
            const slides = state.slides.filter((slide) => slide.to === i);
            const effect = state.merged.includes(i)
              ? 'merge'
              : state.spawned === i
                ? 'spawn'
                : slides.length
                  ? 'slide'
                  : undefined;
            return (
              <span
                key={i}
                className="number-tile"
                aria-label={tr('games.gamePane.x', {
                  value1: String(Math.floor(i / 4) + 1),
                  value2: String((i % 4) + 1),
                  value3: String(n || tr('games.gamePane.emptyCell')),
                })}
              >
                <span key={state.turn} className={tileClass(n)} data-effect={effect}>
                  {n || ''}
                </span>
                {slides.map(({ from, value }) => (
                  <i
                    key={`${state.turn}-${from}`}
                    aria-hidden="true"
                    data-value={value}
                    className={`${tileClass(value)} tile-travel`}
                    style={
                      {
                        '--dx': (from % 4) - (i % 4),
                        '--dy': Math.floor(from / 4) - Math.floor(i / 4),
                      } as CSSProperties
                    }
                  />
                ))}
              </span>
            );
          })}
        </div>
      </GameArena>
      <div className="game-interface">
        <Stats score={state.score} best={best} />
        <aside className="game-tools game-guide">
          <h3>{tr('games.gamePane.controls')}</h3>
          <p>{tr('games.board.tilesInstructions')}</p>
          <p>{tr('games.gamePane.keepChallengingAfterCreating2048')}</p>
          <DirectionPad move={move} />
        </aside>
        <footer className="game-footer">
          <p className="game-status" role="status">
            {state.over
              ? tr('games.gamePane.noMoreMovesAvailableTry')
              : state.won
                ? tr('games.gamePane.2048AchievedChallengeHigherNumbers')
                : state.turn
                  ? tr('games.board.tilesProgress', {
                      moves: String(state.turn),
                      highest: String(Math.max(...state.cells)),
                    })
                  : tr('games.gamePane.useArrowKeysOrDirection')}
          </p>
          <div className="game-actions">
            <button
              onClick={() => {
                setState(newTiles());
                board.current?.focus();
              }}
            >
              {tr('games.survivorGame.restart')}
            </button>
          </div>
        </footer>
      </div>
    </section>
  );
}
