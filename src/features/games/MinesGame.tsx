import { GameArena } from './GameArena';
import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import { MINE_COUNT, newMines, playMines } from './engines';
import { directions } from './classicControls';
import { Stats, useBest } from './shared';
export function MinesGame() {
  const [state, setState] = useState(newMines);
  const [flagMode, setFlagMode] = useState(false);
  const [focusedCell, setFocusedCell] = useState(0);
  const best = useBest('mines', state.won ? state.moves : 0, true);
  const flags = state.cells.filter((c) => c.flag).length;
  return (
    <section className="game-layout classic-play">
      <GameArena>
        <div
          className="game-board mines-board"
          role="group"
          aria-label={tr('games.gamePane.mineSweeperGameBoard')}
        >
          {state.cells.map((cell, i) => (
            <button
              key={i}
              tabIndex={focusedCell === i ? 0 : -1}
              onFocus={() => setFocusedCell(i)}
              data-count={cell.open ? cell.adjacent : undefined}
              data-flagged={cell.flag || undefined}
              className={`mine-cell ${cell.open ? 'opened' : ''} ${state.hit === i ? 'exploded' : ''}`}
              aria-disabled={state.over || (cell.open && (!cell.adjacent || flagMode))}
              aria-label={tr('games.gamePane.x', {
                value1: String(Math.floor(i / 9) + 1),
                value2: String((i % 9) + 1),
                value3: String(
                  cell.open
                    ? cell.mine
                      ? state.hit === i
                        ? tr('games.board.triggeredMine')
                        : tr('games.gamePane.mine')
                      : cell.adjacent
                        ? tr('games.gamePane.minesAround', { adjacent: String(cell.adjacent) })
                        : tr('games.gamePane.emptyCell')
                    : cell.flag
                      ? state.over && !cell.mine
                        ? tr('games.board.incorrectFlag')
                        : tr('games.gamePane.flag')
                      : tr('games.gamePane.closed'),
                ),
              })}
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
      </GameArena>
      <div className="game-interface">
        <Stats
          score={state.moves}
          best={best}
          label={tr('games.gamePane.openCount')}
          bestLabel={tr('games.gamePane.minimumClicksToWin')}
        >
          <div>
            <span>{tr('games.gamePane.bombsFlags')}</span>
            <strong>
              {MINE_COUNT} / {flags}
            </strong>
          </div>
        </Stats>
        <aside className="game-tools game-guide">
          <h3>{tr('games.gamePane.9910Mines')}</h3>
          <p>{tr('games.gamePane.theFirstCellAndIts')}</p>
          <p>
            {tr('games.gamePane.clickOrEnterOpen')}
            <br />
            {tr('games.gamePane.rightClickOrFFlag')}
            <br />
            {tr('games.gamePane.arrowKeysMoveCell')}
          </p>
          <p>{tr('games.board.chordInstructions')}</p>
        </aside>
        <footer className="game-footer">
          <p className="game-status" role="status">
            {state.won
              ? tr('games.gamePane.successYouveFoundAllSafe')
              : state.over
                ? tr('games.gamePane.youSteppedOnAMine')
                : tr('games.gamePane.clickToRevealAllSafe')}
          </p>
          <div className="game-actions">
            <button aria-pressed={flagMode} onClick={() => setFlagMode((v) => !v)}>
              {richText('games.gamePane.flagMode', {
                value1: flagMode ? tr('games.survivorGame.on') : tr('games.survivorGame.off'),
              })}
            </button>
            <button
              onClick={() => {
                setState(newMines());
                setFlagMode(false);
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
