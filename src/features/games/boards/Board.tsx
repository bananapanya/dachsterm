import type { Difficulty } from './difficulty';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

export function useComputerTurn(enabled: boolean, position: object, play: () => void) {
  const move = useEffectEvent(play);
  useEffect(() => {
    if (!enabled) return;
    let timer: number;
    function schedule() {
      window.clearTimeout(timer);
      if (!document.hidden && document.hasFocus()) timer = window.setTimeout(() => move(), 350);
    }
    const cancel = () => window.clearTimeout(timer);
    schedule();
    window.addEventListener('blur', cancel);
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      cancel();
      window.removeEventListener('blur', cancel);
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [enabled, position]);
}

export interface Cell {
  label: string;
  glyph?: string;
  side?: string | null;
}
export function Board({
  game,
  name,
  cells,
  selected,
  targets,
  last,
  choose,
}: {
  game: 'chess' | 'janggi' | 'othello';
  name: string;
  cells: Cell[];
  selected?: number | null;
  targets: number[];
  last: number | null;
  choose: (square: number) => void;
}) {
  const width = game === 'janggi' ? 9 : 8,
    height = cells.length / width;
  const [cursor, setCursor] = useState(0);
  const board = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={board}
      className={'strategy-board strategy-' + game}
      role="group"
      aria-label={name + ' 게임판'}
    >
      {game === 'janggi' && (
        <div className="janggi-lines" aria-hidden="true">
          <i />
          <i />
        </div>
      )}
      {cells.map((cell, sq) => {
        const x = sq % width,
          y = Math.floor(sq / width);
        const target = targets.includes(sq);
        const coord =
          game === 'janggi'
            ? y + 1 + '행 ' + (x + 1) + '열'
            : String.fromCharCode(97 + x) + (game === 'chess' ? height - y : y + 1);
        return (
          <button
            key={sq}
            type="button"
            tabIndex={sq === cursor ? 0 : -1}
            data-shade={(x + y) % 2}
            data-target={target || undefined}
            data-last={last === sq || undefined}
            aria-pressed={selected == null ? undefined : selected === sq}
            aria-label={[coord, cell.label, target ? '착수 가능' : ''].filter(Boolean).join(' ')}
            onFocus={() => setCursor(sq)}
            onClick={() => choose(sq)}
            onKeyDown={(e) => {
              if (e.altKey || e.ctrlKey || e.metaKey) return;
              const step: Record<string, number> = {
                ArrowLeft: x ? -1 : 0,
                ArrowRight: x + 1 < width ? 1 : 0,
                ArrowUp: y ? -width : 0,
                ArrowDown: y + 1 < height ? width : 0,
              };
              if (!(e.key in step)) return;
              e.preventDefault();
              e.stopPropagation();
              board.current?.querySelectorAll('button')[sq + step[e.key]]?.focus();
            }}
          >
            {cell.glyph && (
              <span className="strategy-piece" data-side={cell.side} aria-hidden="true">
                {cell.glyph}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
export function useMatchOptions() {
  const [computer, setComputer] = useState(true);
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  return { computer, setComputer, difficulty, setDifficulty };
}

export function MatchOptions({
  computer,
  setComputer,
  difficulty,
  setDifficulty,
  restart,
}: ReturnType<typeof useMatchOptions> & {
  restart: () => void;
}) {
  return (
    <div className="strategy-options">
      <label>
        대국 상대{' '}
        <select
          value={computer ? 'computer' : 'local'}
          onChange={(e) => setComputer(e.target.value === 'computer')}
        >
          <option value="computer">컴퓨터</option>
          <option value="local">같은 기기 2인</option>
        </select>
      </label>
      {computer && (
        <label>
          난이도{' '}
          <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}>
            <option value="easy">쉬움</option>
            <option value="normal">보통</option>
            <option value="hard">어려움</option>
          </select>
        </label>
      )}
      <button onClick={restart}>다시 시작</button>
    </div>
  );
}
