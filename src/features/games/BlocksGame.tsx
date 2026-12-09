import { GameArena } from './GameArena';
import { tr } from '../../lib/i18n';
import { useCallback, useState, type CSSProperties } from 'react';
import { BLOCK_SHAPES, newBlocks, moveBlocks, ghostPiece, type BlockAction } from './engines';
import { useClock } from './classicControls';
import { DirectionPad } from './DirectionPad';
import { useBest, useRound, Stats, RoundControls, phaseText } from './shared';
function PiecePreview({ index, label }: { index: number | null; label: string }) {
  const shape = index === null ? null : BLOCK_SHAPES[index];
  return (
    <div className="piece-preview">
      <h3>{label}</h3>
      <div className="piece-well">
        {shape ? (
          <div
            className="next-block"
            aria-label={tr('games.board.preview', { piece: String(label) })}
            style={{ '--columns': shape[0].length } as CSSProperties}
          >
            {shape.flat().map((cell, i) => (
              <span key={i} className={`block-cell block-${cell}`} />
            ))}
          </div>
        ) : (
          <span aria-label={tr('games.board.holdEmpty')}>—</span>
        )}
      </div>
    </div>
  );
}
export function BlocksGame({ active }: { active: boolean }) {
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
      className="game-layout classic-play"
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) round.pause();
      }}
    >
      <GameArena ratio={0.5}>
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
              c: 'hold',
              C: 'hold',
            };
            if (action[e.key]) {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat || (e.key !== ' ' && e.key.toLowerCase() !== 'c')) move(action[e.key]);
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
      </GameArena>
      <div className="game-interface">
        <div className="game-metrics block-metrics">
          <Stats score={state.score} best={best}>
            <div>
              <span>{tr('games.gamePane.lineLevel')}</span>
              <strong>
                {state.lines} / {1 + Math.floor(state.lines / 10)}
              </strong>
            </div>
          </Stats>
          <div className="piece-rack">
            <PiecePreview index={state.bag[0]} label={tr('games.gamePane.nextBlock')} />
            <PiecePreview index={state.held} label={tr('games.board.heldPiece')} />
          </div>
        </div>
        <aside className="game-tools game-guide">
          <p>
            {tr('games.gamePane.move')}
            <br />
            {tr('games.gamePane.rotateMoveDown')}
            <br />
            {tr('games.gamePane.spaceToDropImmediately')}
            <br />
            {tr('games.board.holdPause')}
          </p>
          <DirectionPad
            verticalLabel={tr('games.gamePane.rotateBlock')}
            move={(d) => move(d === 'up' ? 'rotate' : d)}
          />
          <button
            disabled={!playing || !state.canHold}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => move('hold')}
          >
            {tr('games.board.holdPiece')}
          </button>
          <button onMouseDown={(event) => event.preventDefault()} onClick={() => move('drop')}>
            {tr('games.gamePane.dropImmediately')}
          </button>
        </aside>
        <footer className="game-footer">
          <p className="game-status" role="status">
            {phaseText(round.phase, state.over)}
          </p>
          <RoundControls round={round} over={state.over} restart={() => setState(newBlocks())} />
        </footer>
      </div>
    </section>
  );
}
