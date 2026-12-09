import { GameArena } from './GameArena';
import { MinesGame } from './MinesGame';
import { richText, tr } from '../../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { games, type GameId } from './catalog';
import { BoardGames } from './boards/BoardGames';
import { newSnake, stepSnake, turnSnake, type Direction } from './engines';
import { BlocksGame } from './BlocksGame';
import { TilesGame } from './TilesGame';
import { directions, useBoardSwipe, useClock } from './classicControls';
import { DirectionPad } from './DirectionPad';
import { useBest, useRound, Stats, RoundControls, phaseText } from './shared';
import { DachsSnackGame } from './DachsGames';
import { ScentGame } from './scent/ScentGame';
import { DachsAdventureGame } from './AdventureGame';
import { SurvivorGame, type SurvivorCloseRegistration } from './survivor/SurvivorGame';
import './games.css';
import './classicGames.css';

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
  const swipe = useBoardSwipe(move);
  const segments = new Map(state.body.map((p, i) => [p.y * 16 + p.x, i]));
  return (
    <section
      className="game-layout classic-play"
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) round.pause();
      }}
    >
      <GameArena>
        <div
          {...swipe}
          className="game-board snake-board"
          data-direction={state.direction}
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
            const segment = segments.get(i);
            const food = state.food?.x === x && state.food?.y === y;
            const previous = segment !== undefined && segment > 0 ? state.body[segment - 1] : null;
            return (
              <span
                key={i}
                className={`snake-cell ${segment === 0 ? 'snake-head' : previous ? 'snake-body' : food ? 'snake-food' : ''}`}
              >
                {previous && (
                  <i
                    className="snake-link"
                    style={{ left: `${(previous.x - x) * 50}%`, top: `${(previous.y - y) * 50}%` }}
                  />
                )}
              </span>
            );
          })}
        </div>
      </GameArena>
      <div className="game-interface">
        <Stats score={state.score} best={best} />
        <aside className="game-tools game-guide">
          <h3>{tr('games.gamePane.controls')}</h3>
          <p>{tr('games.board.snakeInstructions')}</p>
          <p>{tr('games.gamePane.food10PointsPTo')}</p>
          <DirectionPad move={move} />
        </aside>
        <footer className="game-footer">
          <p className="game-status" role="status">
            {phaseText(round.phase, state.over, state.won)}
          </p>
          <RoundControls round={round} over={state.over} restart={() => setState(newSnake())} />
        </footer>
      </div>
    </section>
  );
}
const classicGames = {
  blocks: BlocksGame,
  snake: SnakeGame,
  tiles: TilesGame,
  mines: MinesGame,
  snack: DachsSnackGame,
  scent: ScentGame,
  adventure: DachsAdventureGame,
};
export default function GamePane({
  game,
  active,
  visible = active,
  leave,
  registerSurvivorClose: registerClose,
}: {
  game: GameId;
  active: boolean; // Owns the keyboard. Losing it pauses the round.
  visible?: boolean; // Split panes can remain visible while paused.
  leave: () => void;
  registerSurvivorClose?: SurvivorCloseRegistration;
}) {
  const pane = useRef<HTMLElement>(null);
  const [roomForTools, setRoomForTools] = useState(true);
  const [toolsPreference, setToolsPreference] = useState<boolean | null>(null);
  const showTools = toolsPreference ?? roomForTools;
  useEffect(() => {
    const element = pane.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setRoomForTools(width >= 560 || height >= 540);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const boardGame = game === 'chess' || game === 'janggi' || game === 'othello';
  const ClassicGame = !boardGame && game !== 'survivor' ? classicGames[game] : null;
  useEffect(() => {
    if (active && game !== 'survivor')
      pane.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [active, game]);
  return (
    <section
      ref={pane}
      className={`game-terminal ${['blocks', 'snake', 'tiles', 'mines'].includes(game) ? 'classic-terminal' : ''}`}
      data-tools={showTools ? 'open' : 'closed'}
      role="tabpanel"
      tabIndex={-1}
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
        <strong>{games.find((item) => item.id === game)?.title}</strong>
        <button
          className="game-tools-toggle"
          aria-expanded={showTools}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setToolsPreference(!showTools)}
        >
          {tr('games.gamePane.tools')}
        </button>
        <button onClick={leave}>
          {richText('games.gamePane.goBackToTasks', { value1: <kbd>Esc</kbd> })}
        </button>
      </div>
      {boardGame && <BoardGames game={game} active={active} />}
      {ClassicGame && <ClassicGame active={active} />}
      {game === 'survivor' && <SurvivorGame active={active} registerClose={registerClose} />}
    </section>
  );
}
