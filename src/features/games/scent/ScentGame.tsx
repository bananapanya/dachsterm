import { GameArena } from '../GameArena';
import { useCallback, useEffect, useState } from 'react';
import { tr } from '../../../lib/i18n';
import { readSetting, saveSetting } from '../../../lib/saveSetting';
import { type Direction } from '../engines';
import { useBest, useFrame, useRound } from '../shared';
import { directions, useBoardSwipe } from '../classicControls';
import { DirectionPad } from '../DirectionPad';
import { Bone, MazeBoard } from './MazeBoard';
import { newChase, stepChase, continueChase, steerChase } from './chase';
import { mazes } from './mazes';
import { useChaseSound } from './useChaseSound';
import './scent.css';

const keys: Record<string, Direction> = {
  ...directions,
  w: 'up',
  a: 'left',
  s: 'down',
  d: 'right',
};
export function ScentGame({ active }: { active: boolean }) {
  const [state, setState] = useState(() => newChase());
  const [unlocked, setUnlocked] = useState(() => {
    const stage = Number(readSetting('dachsterm.games.scent.stage'));
    return Number.isInteger(stage) && stage >= 0 && stage < mazes.length ? stage : 0;
  });
  const reached = state.phase === 'clear' ? state.stage + 1 : state.stage;
  if (reached > unlocked) setUnlocked(reached);
  useEffect(() => saveSetting('dachsterm.games.scent.stage', String(unlocked)), [unlocked]);
  const { board, ...round } = useRound(active);
  const best = useBest('scent', state.score);
  const playing = active && round.phase === 'playing' && state.phase === 'running';
  const tick = useCallback((dt: number) => setState((s) => stepChase(s, dt)), []);
  useFrame(playing, tick);
  const sound = useChaseSound(state, active && round.phase === 'playing');
  const maze = mazes[state.stage];
  const stageName = tr(`games.scent.${maze.district}`);
  const ended = state.phase === 'won' || state.phase === 'lost';
  const paused = round.phase === 'paused';
  const ready = round.phase === 'ready';
  const covered = !ready && (paused || state.phase !== 'running');
  const move = (direction: Direction) => {
    if (!playing) return;
    setState((s) => steerChase(s, direction));
    board.current?.focus();
  };
  const swipe = useBoardSwipe(move);
  const action = () => {
    if (!active) return;
    if (playing) {
      round.pause();
      return;
    }
    if (ended) {
      setState(newChase());
      round.reset();
      return;
    }
    setState(continueChase);
    sound.unlock();
    round.start();
  };
  const actionText = ended
    ? tr('games.scent.playAgain')
    : state.phase === 'clear'
      ? tr('games.scent.next')
      : state.phase === 'caught'
        ? tr('games.scent.rejoin')
        : paused
          ? tr('games.shared.resume')
          : ready
            ? tr('games.scent.start')
            : tr('games.shared.pause');
  const status =
    state.phase === 'won'
      ? tr('games.scent.home')
      : state.phase === 'lost'
        ? tr('games.scent.over')
        : state.phase === 'caught'
          ? tr('games.scent.caught')
          : state.phase === 'clear'
            ? tr('games.scent.cleared')
            : paused
              ? tr('games.shared.pause')
              : '';
  const total = maze.treats.size,
    collected = total - state.remaining.size;
  const holdFocus = (e: React.MouseEvent) => e.preventDefault();
  return (
    <section
      className="game-layout scent-game"
      data-district={maze.district}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) round.pause();
      }}
    >
      <GameArena ratio={maze.width / maze.height}>
        <div
          className="scent-field scent-board"
          data-phase={state.phase}
          ref={board}
          role="group"
          tabIndex={0}
          aria-label={tr('games.scent.board')}
          {...(playing ? swipe : {})}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || e.altKey || e.metaKey || e.ctrlKey) return;
            const direction = keys[e.key] ?? keys[e.key.toLowerCase()];
            if (direction) {
              e.preventDefault();
              e.stopPropagation();
              move(direction);
            } else if (e.key.toLowerCase() === 'p' || e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) action();
            }
          }}
        >
          <MazeBoard state={state} moving={playing} />
          {covered && (
            <div className="scent-cover">
              <div className="scent-ticket">
                <strong role="status">{status}</strong>
                <span>
                  {ended
                    ? tr('games.scent.results', { score: state.score, cats: state.tags })
                    : state.phase === 'clear'
                      ? tr('games.scent.bonus')
                      : state.phase === 'caught'
                        ? tr('games.scent.keepTrail')
                        : stageName}
                </span>
                <button className="scent-primary" onMouseDown={holdFocus} onClick={action}>
                  {actionText} →
                </button>
                {paused && state.phase === 'running' && (
                  <button
                    onMouseDown={holdFocus}
                    onClick={() => {
                      setState(newChase());
                      round.reset();
                    }}
                  >
                    {tr('games.shared.restart')}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </GameArena>
      <div className="game-interface">
        <div className="game-metrics">
          <header className="scent-mast">
            <div>
              <span className="scent-chapter">
                {tr('games.scent.stage', {
                  current: String(state.stage + 1).padStart(2, '0'),
                  total: mazes.length.toString().padStart(2, '0'),
                })}
              </span>
              <h2>{stageName}</h2>
            </div>
            <dl className="scent-hud">
              <div>
                <dt>{tr('games.shared.score')}</dt>
                <dd data-testid="game-score">{String(state.score).padStart(5, '0')}</dd>
              </div>
              <div>
                <dt>{tr('games.shared.bestScore')}</dt>
                <dd>{String(best).padStart(5, '0')}</dd>
              </div>
              <div>
                <dt>{tr('games.scent.lives')}</dt>
                <dd
                  className="scent-hearts"
                  aria-label={tr('games.scent.lifeCount', { count: state.lives })}
                >
                  {[1, 2, 3].map((n) => (
                    <span key={n} aria-hidden="true" className={n > state.lives ? 'spent' : ''}>
                      ♥
                    </span>
                  ))}
                </dd>
              </div>
            </dl>
          </header>
          <div className="scent-tally">
            <span>
              {state.power > 0 && state.phase === 'running'
                ? tr('games.scent.power', { seconds: Math.ceil(state.power) })
                : tr('games.scent.treats')}
            </span>
            <progress value={collected} max={total} aria-label={tr('games.scent.treats')} />
            <strong>
              {collected} / {total}
            </strong>
          </div>
        </div>
        <aside className="game-tools scent-guide">
          {playing && (
            <div className="scent-touch">
              <DirectionPad move={move} />
            </div>
          )}

          <div
            className="scent-postcard"
            aria-hidden="true"
            style={{ backgroundPositionX: `${[0, 25, 50, 76, 100][state.stage]}%` }}
          />
          <div className="scent-brief">
            <h3>{tr('games.scent.goal')}</h3>
            <p>{tr(`games.scent.${maze.district}Tip`)}</p>
            <div className="scent-bone-tip">
              <svg viewBox="-12 -12 24 24" aria-hidden="true">
                <Bone />
              </svg>
              <span>{tr('games.scent.boneTip')}</span>
            </div>
            {ready && unlocked > 0 && (
              <label className="scent-select">
                {tr('games.scent.departure')}
                <select
                  value={state.stage}
                  onChange={(e) => setState(newChase(Number(e.target.value)))}
                >
                  {mazes.slice(0, unlocked + 1).map((m, i) => (
                    <option key={m.district} value={i}>
                      {tr(`games.scent.${m.district}`)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="scent-keys">
            <kbd>↑ ↓ ← →</kbd>
            <span>/</span>
            <kbd>W A S D</kbd>
            <span>{tr('games.scent.move')}</span>
            <kbd>P</kbd>
            <span>{tr('games.shared.pause')}</span>
          </div>
        </aside>
        <footer className="game-footer scent-controls">
          {!covered && (
            <button className="scent-primary" onMouseDown={holdFocus} onClick={action}>
              {playing ? 'Ⅱ' : '▶'} {actionText}
            </button>
          )}
          <button
            onMouseDown={holdFocus}
            aria-pressed={sound.enabled}
            onClick={() => {
              sound.toggle();
              board.current?.focus();
            }}
          >
            {sound.enabled ? '♪' : '♩'}{' '}
            {tr(sound.enabled ? 'games.scent.soundOn' : 'games.scent.soundOff')}
          </button>
        </footer>
      </div>
    </section>
  );
}
