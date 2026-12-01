import { useCallback, useEffect, useRef, useState } from 'react';
import { games, type GameId } from './catalog';
import { BoardGames } from './boards/BoardGames';
import {
  MINE_COUNT,
  newMines,
  newSnake,
  playMines,
  stepSnake,
  turnSnake,
  type Direction,
} from './engines';
import { BlocksGame } from './BlocksGame';
import { TilesGame } from './TilesGame';
import { directions, useBoardSwipe, useClock } from './classicControls';
import { DirectionPad } from './DirectionPad';
import { useBest, useRound, Stats, RoundControls, phaseText } from './shared';
import { DachsSnackGame } from './DachsGames';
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
      className="game-play classic-play"
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) round.pause();
      }}
    >
      <Stats score={state.score} best={best} />
      <div className="game-stage">
        <div
          {...swipe}
          className="game-board snake-board"
          data-direction={state.direction}
          ref={board}
          tabIndex={0}
          role="group"
          aria-label="스네이크 게임판"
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
        <aside className="game-guide">
          <h3>조작</h3>
          <p>방향키나 스와이프로 먹이를 모으세요. 벽이나 몸에 닿으면 끝납니다.</p>
          <p>먹이 +10점 · P 일시정지</p>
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
function MinesGame() {
  const [state, setState] = useState(newMines);
  const [flagMode, setFlagMode] = useState(false);
  const [focusedCell, setFocusedCell] = useState(0);
  const best = useBest('mines', state.won ? state.moves : 0, true);
  const flags = state.cells.filter((c) => c.flag).length;
  return (
    <section className="game-play classic-play">
      <Stats score={state.moves} best={best} label="열기 횟수" bestLabel="최소 클릭 승리">
        <div>
          <span>지뢰 / 깃발</span>
          <strong>
            {MINE_COUNT} / {flags}
          </strong>
        </div>
      </Stats>
      <div className="game-stage">
        <div className="game-board mines-board" role="group" aria-label="지뢰찾기 게임판">
          {state.cells.map((cell, i) => (
            <button
              key={i}
              tabIndex={focusedCell === i ? 0 : -1}
              onFocus={() => setFocusedCell(i)}
              data-count={cell.open ? cell.adjacent : undefined}
              data-flagged={cell.flag || undefined}
              className={`mine-cell ${cell.open ? 'opened' : ''} ${state.hit === i ? 'exploded' : ''}`}
              aria-disabled={state.over || (cell.open && (!cell.adjacent || flagMode))}
              aria-label={`${Math.floor(i / 9) + 1}행 ${(i % 9) + 1}열 ${cell.open ? (cell.mine ? (state.hit === i ? '밟은 지뢰' : '지뢰') : cell.adjacent ? `주변 지뢰 ${cell.adjacent}개` : '빈칸') : cell.flag ? (state.over && !cell.mine ? '잘못 표시한 깃발' : '깃발') : '닫힘'}`}
              onClick={(e) => setState((s) => playMines(s, i, flagMode || e.shiftKey))}
              onContextMenu={(e) => {
                e.preventDefault();
                setState((s) => playMines(s, i, true));
              }}
              onKeyDown={(e) => {
                if (e.key.toLowerCase() === 'f') {
                  e.preventDefault();
                  setState((s) => playMines(s, i, true));
                }
                if (directions[e.key]) {
                  e.preventDefault();
                  const x = i % 9,
                    y = Math.floor(i / 9);
                  const next =
                    e.key === 'ArrowLeft'
                      ? y * 9 + Math.max(0, x - 1)
                      : e.key === 'ArrowRight'
                        ? y * 9 + Math.min(8, x + 1)
                        : e.key === 'ArrowUp'
                          ? Math.max(0, y - 1) * 9 + x
                          : Math.min(8, y + 1) * 9 + x;
                  (e.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus();
                }
              }}
            >
              {cell.open
                ? cell.mine
                  ? '✹'
                  : cell.adjacent || ''
                : cell.flag
                  ? state.over && !cell.mine
                    ? '×'
                    : '⚑'
                  : ''}
            </button>
          ))}
        </div>
        <aside className="game-guide">
          <h3>9 × 9 · 지뢰 10개</h3>
          <p>첫 칸과 그 주변은 안전합니다. 숫자는 주변 8칸의 지뢰 수예요.</p>
          <p>
            클릭 / Enter: 열기
            <br />
            우클릭 / F: 깃발
            <br />
            방향키: 칸 이동
          </p>
          <p>숫자만큼 깃발을 꽂고 그 숫자를 다시 누르면 주변 칸이 함께 열립니다.</p>
          <button aria-pressed={flagMode} onClick={() => setFlagMode((v) => !v)}>
            깃발 모드 {flagMode ? '켜짐' : '꺼짐'}
          </button>
        </aside>
      </div>
      <p className="game-status" role="status">
        {state.won
          ? '성공! 모든 안전한 칸을 찾았습니다.'
          : state.over
            ? '지뢰를 밟았습니다. 다시 도전해 보세요.'
            : '지뢰를 피해 모든 안전한 칸을 열어보세요.'}
      </p>
      <div className="game-actions">
        <button
          onClick={() => {
            setState(newMines());
            setFlagMode(false);
          }}
        >
          다시 시작
        </button>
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
  /** The keyboard belongs to this game. A round pauses without it. */
  active: boolean;
  /** On screen, which a game beside the focused group is even while paused. */
  visible?: boolean;
  leave: () => void;
  registerSurvivorClose?: SurvivorCloseRegistration;
}) {
  const pane = useRef<HTMLElement>(null);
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
          작업으로 돌아가기 <kbd>Esc</kbd>
        </button>
      </div>
      {boardGame && <BoardGames game={game} active={active} />}
      {ClassicGame && <ClassicGame active={active} />}
      {game === 'survivor' && <SurvivorGame active={active} registerClose={registerClose} />}
      <p className="games-footnote">
        탭 전환 시 현재 판 유지 · 탭을 닫으면 종료{!boardGame && ' · 기록은 로컬 저장'}
      </p>
    </section>
  );
}
