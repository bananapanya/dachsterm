import { MinesGame } from './MinesGame';
import { richText, tr } from '../../lib/i18n';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { games, type GameId } from './catalog';
import {
  BLOCK_SHAPES,
  ghostPiece,
  moveBlocks,
  moveTiles,
  newBlocks,
  newSnake,
  newTiles,
  stepSnake,
  turnSnake,
  type BlockAction,
  type Direction,
} from './engines';
import { DirectionPad } from './DirectionPad';
import { useBest, useRound, Stats, RoundControls, phaseText } from './shared';
import { DachsSnackGame } from './DachsGames';
import { DachsAdventureGame } from './AdventureGame';
import { SurvivorGame, type SurvivorCloseRegistration } from './survivor/SurvivorGame';
import './games.css';

const directions: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

function useClock(running: boolean, delay: number, tick: () => void) {
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(tick, delay);
    return () => window.clearInterval(timer);
  }, [running, delay, tick]);
}
function BlocksGame({ active }: { active: boolean }) {
  const [state, setState] = useState(newBlocks);
  const { board, ...round } = useRound(active);
  const best = useBest('blocks', state.score);
  const playing = round.phase === 'playing' && !state.over;
  const tick = useCallback(() => setState((s) => moveBlocks(s, 'tick')), []);
  useClock(playing, Math.max(100, 700 - Math.floor(state.lines / 10) * 65), tick);
  const move = (action: BlockAction) => {
    if (playing) setState((s) => moveBlocks(s, action));
    board.current?.focus();
  };
  const cells = state.board.map((row) => [...row]);
  const ghost = ghostPiece(state);
  if (!state.over) {
    ghost.cells.forEach((row, y) =>
      row.forEach((cell, x) => {
        if (cell) cells[ghost.y + y][ghost.x + x] = -1;
      }),
    );
    state.piece.cells.forEach((row, y) =>
      row.forEach((cell, x) => {
        if (cell) cells[state.piece.y + y][state.piece.x + x] = cell;
      }),
    );
  }
  return (
    <section
      className="game-play"
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) round.pause();
      }}
    >
      <Stats score={state.score} best={best}>
        <div>
          <span>{tr('games.gamePane.lineLevel')}</span>
          <strong>
            {state.lines} / {1 + Math.floor(state.lines / 10)}
          </strong>
        </div>
      </Stats>
      <div className="game-stage">
        <div
          className="game-board blocks-board"
          ref={board}
          tabIndex={0}
          role="group"
          aria-label={tr('games.gamePane.blockPuzzleGameBoard')}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
            const action: Record<string, BlockAction> = {
              ArrowLeft: 'left',
              ArrowRight: 'right',
              ArrowDown: 'down',
              ArrowUp: 'rotate',
              ' ': 'drop',
            };
            if (action[e.key]) {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat || e.key !== ' ') move(action[e.key]);
            }
            if (e.key.toLowerCase() === 'p') {
              e.preventDefault();
              round.pause();
            }
          }}
        >
          {cells.flatMap((row, y) =>
            row.map((cell, x) => <span key={`${x}-${y}`} className={`block-cell block-${cell}`} />),
          )}
        </div>
        <aside className="game-guide">
          <h3>{tr('games.gamePane.nextBlock')}</h3>
          <div
            className="next-block"
            style={{ '--columns': BLOCK_SHAPES[state.bag[0] ?? 0][0].length } as CSSProperties}
            aria-label={
              state.bag.length
                ? tr('games.gamePane.nextBlockPreview')
                : tr('games.gamePane.randomlySelectFromNextGroup')
            }
          >
            {state.bag.length ? (
              BLOCK_SHAPES[state.bag[0]]
                .flat()
                .map((cell, i) => <span key={i} className={`block-cell block-${cell}`} />)
            ) : (
              <span>?</span>
            )}
          </div>
          <p>
            {tr('games.gamePane.move')}
            <br />
            {tr('games.gamePane.rotateMoveDown')}
            <br />
            {tr('games.gamePane.spaceToDropImmediately')}
            <br />
            {tr('games.gamePane.pToPause')}
          </p>
          <DirectionPad
            verticalLabel={tr('games.gamePane.rotateBlock')}
            move={(d) => move(d === 'up' ? 'rotate' : d)}
          />
          <button onClick={() => move('drop')}>{tr('games.gamePane.dropImmediately')}</button>
        </aside>
      </div>
      <p className="game-status" role="status">
        {phaseText(round.phase, state.over)}
      </p>
      <RoundControls round={round} over={state.over} restart={() => setState(newBlocks())} />
    </section>
  );
}
function SnakeGame({ active }: { active: boolean }) {
  const [state, setState] = useState(newSnake);
  const { board, ...round } = useRound(active);
  const best = useBest('snake', state.score);
  const playing = round.phase === 'playing' && !state.over;
  const tick = useCallback(() => setState((s) => stepSnake(s)), []);
  useClock(playing, Math.max(85, 200 - state.score), tick);
  const move = (direction: Direction) => {
    if (playing) setState((s) => turnSnake(s, direction));
    board.current?.focus();
  };
  return (
    <section
      className="game-play"
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) round.pause();
      }}
    >
      <Stats score={state.score} best={best} />
      <div className="game-stage">
        <div
          className="game-board snake-board"
          ref={board}
          tabIndex={0}
          role="group"
          aria-label={tr('games.gamePane.snakeGameBoard')}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
            if (directions[e.key]) {
              e.preventDefault();
              e.stopPropagation();
              move(directions[e.key]);
            }
            if (e.key.toLowerCase() === 'p') {
              e.preventDefault();
              round.pause();
            }
          }}
        >
          {Array.from({ length: 256 }, (_, i) => {
            const x = i % 16,
              y = Math.floor(i / 16);
            const snake = state.body.findIndex((p) => p.x === x && p.y === y);
            const food = state.food?.x === x && state.food?.y === y;
            return (
              <span
                key={i}
                className={`snake-cell ${snake === 0 ? 'snake-head' : snake > 0 ? 'snake-body' : food ? 'snake-food' : ''}`}
              >
                {snake === 0 ? '•' : food ? '◆' : ''}
              </span>
            );
          })}
        </div>
        <aside className="game-guide">
          <h3>{tr('games.gamePane.controls')}</h3>
          <p>{tr('games.gamePane.useArrowKeysToMove')}</p>
          <p>{tr('games.gamePane.food10PointsPTo')}</p>
          <DirectionPad move={move} />
        </aside>
      </div>
      <p className="game-status" role="status">
        {phaseText(round.phase, state.over, state.won)}
      </p>
      <RoundControls round={round} over={state.over} restart={() => setState(newSnake())} />
    </section>
  );
}
function TilesGame() {
  const [state, setState] = useState(newTiles);
  const board = useRef<HTMLDivElement>(null);
  const best = useBest('tiles', state.score);
  const move = (direction: Direction) => {
    setState((s) => moveTiles(s, direction));
    board.current?.focus();
  };
  return (
    <section className="game-play">
      <Stats score={state.score} best={best} />
      <div className="game-stage">
        <div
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
          {state.cells.map((n, i) => (
            <span
              key={i}
              className={`number-tile tile-${n ? Math.min(Math.log2(n), 4) : 0}`}
              aria-label={tr('games.gamePane.x', {
                value1: Math.floor(i / 4) + 1,
                value2: (i % 4) + 1,
                value3: n || tr('games.gamePane.emptyCell'),
              })}
            >
              {n || ''}
            </span>
          ))}
        </div>
        <aside className="game-guide">
          <h3>{tr('games.gamePane.controls')}</h3>
          <p>{tr('games.gamePane.clickTheBoardAndUse')}</p>
          <p>{tr('games.gamePane.keepChallengingAfterCreating2048')}</p>
          <DirectionPad move={move} />
        </aside>
      </div>
      <p className="game-status" role="status">
        {state.over
          ? tr('games.gamePane.noMoreMovesAvailableTry')
          : state.won
            ? tr('games.gamePane.2048AchievedChallengeHigherNumbers')
            : tr('games.gamePane.useArrowKeysOrDirection')}
      </p>
      <div className="game-actions">
        <button
          onClick={() => {
            setState(newTiles());
            board.current?.focus();
          }}
        >
          {tr('games.gamePane.restart')}
        </button>
      </div>
    </section>
  );
}
export default function GamePane({
  game,
  active,
  visible = active,
  leave,
  registerSurvivorClose,
}: {
  game: GameId;
  /** The keyboard belongs to this game. A round pauses without it. */
  active: boolean;
  /** On screen, which a game beside the focused group is even while paused. */
  visible?: boolean;
  leave: () => void;
  registerSurvivorClose?: SurvivorCloseRegistration;
}) {
  const pane = useRef<HTMLElement>(null);
  useEffect(() => {
    if (active && game !== 'survivor')
      pane.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [active, game]);
  return (
    <section
      ref={pane}
      className="game-terminal"
      role="tabpanel"
      id={`game-panel-${game}`}
      aria-labelledby={`game-tab-${game}`}
      hidden={!visible}
      inert={!visible}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          leave();
        }
      }}
    >
      <div className="game-terminal-heading">
        <span>
          {games.find((item) => item.id === game)?.title} <small>/ local</small>
        </span>
        <button onClick={leave}>
          {richText('games.gamePane.goBackToTasks', { value1: <kbd>Esc</kbd> })}
        </button>
      </div>
      {game === 'blocks' ? (
        <BlocksGame active={active} />
      ) : game === 'snake' ? (
        <SnakeGame active={active} />
      ) : game === 'tiles' ? (
        <TilesGame />
      ) : game === 'snack' ? (
        <DachsSnackGame active={active} />
      ) : game === 'adventure' ? (
        <DachsAdventureGame active={active} />
      ) : game === 'survivor' ? (
        <SurvivorGame active={active} registerClose={registerSurvivorClose} />
      ) : (
        <MinesGame />
      )}
      <p className="games-footnote">{tr('games.gamePane.keepCurrentGameStateWhen')}</p>
    </section>
  );
}
