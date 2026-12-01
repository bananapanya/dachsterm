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
    <section className="game-play classic-play">
      <Stats score={state.score} best={best} />
      <div className="game-stage">
        <div
          {...swipe}
          ref={board}
          className="game-board tiles-board"
          tabIndex={0}
          role="group"
          aria-label="2048 게임판"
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
                aria-label={`${Math.floor(i / 4) + 1}행 ${(i % 4) + 1}열 ${n || '빈칸'}`}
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
        <aside className="game-guide">
          <h3>조작</h3>
          <p>방향키를 누르거나 게임판을 밀어 보세요. 같은 숫자가 만나면 합쳐집니다.</p>
          <p>2048을 만든 뒤에도 계속 도전할 수 있어요.</p>
          <DirectionPad move={move} />
        </aside>
      </div>
      <p className="game-status" role="status">
        {state.over
          ? '더 이상 움직일 수 없습니다. 다시 도전해 보세요.'
          : state.won
            ? '2048 달성! 더 큰 숫자에 도전하세요.'
            : state.turn
              ? `${state.turn}수 · 가장 큰 타일 ${Math.max(...state.cells)}`
              : '방향키 또는 화살표 버튼으로 시작하세요.'}
      </p>
      <div className="game-actions">
        <button
          onClick={() => {
            setState(newTiles());
            board.current?.focus();
          }}
        >
          다시 시작
        </button>
      </div>
    </section>
  );
}
