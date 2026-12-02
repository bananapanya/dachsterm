import { AdventureRoundStatus } from './AdventureRoundStatus';
import { richText, tr } from '../../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DachsSprite } from './DachsSprite';
import { RoundControls, Stats, useBest, useRound, useBoardWidth, useFrame } from './shared';
import {
  ADVENTURE_FLOOR as FLOOR,
  ADVENTURE_HEIGHT,
  newAdventure,
  nextAdventure,
  retryAdventure,
  stepAdventure,
  adventureCamera,
  adventureMotion,
  type AdventureInput,
} from './adventureEngine';

import { BIOMES, randomAdventureSeed } from './adventureLevels';
import {
  AdventureScenery,
  AdventureTerrain,
  AdventureEnemies,
  AdventureBossView,
} from './AdventureWorld';
import { useAdventureAudio } from './adventureAudio';

export function DachsAdventureGame({ active }: { active: boolean }) {
  const [state, setState] = useState(() => newAdventure(randomAdventureSeed()));
  const [seedText, setSeedText] = useState(String(state.level.seed));
  const level = state.level;
  const { board, ...round } = useRound(active);
  const actualWidth = useBoardWidth(board);
  const width = Math.max(480, actualWidth);
  const best = useBest('adventure', Math.floor(state.distance));
  const playing = active && round.phase === 'playing' && !state.over;
  const sound = useAdventureAudio(state, playing);
  const held = useRef(new Set<string>());
  const pointers = useRef(new Map<number, number>());
  const input = useRef<AdventureInput>({ direction: 0 });
  const discardPending = useRef(false);
  const clear = useCallback(() => {
    held.current.clear();
    pointers.current.clear();
    input.current = { direction: 0 };
    discardPending.current = true;
  }, []);
  useEffect(() => {
    if (!playing) clear();
  }, [playing, clear]);
  const tick = useCallback((dt: number) => {
    const frameInput = { ...input.current };
    const discard = discardPending.current;
    discardPending.current = false;
    input.current.jump = false;
    input.current.bite = false;
    input.current.stomp = false;
    setState((s) =>
      stepAdventure(discard ? { ...s, pending: { direction: 0 } } : s, dt, frameInput),
    );
  }, []);
  useFrame(playing, tick);
  const releaseDirection = (event: { pointerId: number }) => {
    pointers.current.delete(event.pointerId);
    syncDirection();
  };
  const syncDirection = () => {
    const directions = [...pointers.current.values()];
    input.current.direction =
      Number(held.current.has('ArrowRight') || held.current.has('d') || directions.includes(1)) -
      Number(held.current.has('ArrowLeft') || held.current.has('a') || directions.includes(-1));
  };
  const action = (kind: 'jump' | 'bite' | 'stomp') => {
    sound.unlock();
    if (playing) input.current[kind] = true;
    board.current?.focus();
  };
  const camera = adventureCamera(state, width);
  const motion = adventureMotion(state);
  const running = motion === 'run';
  const sprite =
    motion === 'hurt'
      ? 5
      : motion === 'bite'
        ? 4
        : motion === 'jump' || motion === 'fall' || motion === 'stomp'
          ? 3
          : running
            ? 1 + (Math.floor(state.elapsed * 10) % 2)
            : 0;
  const stride = Math.sin(state.elapsed * 22);
  const bounce = running
    ? Math.abs(stride) * 4
    : motion === 'idle'
      ? Math.sin(state.elapsed * 3) * 1.2
      : 0;
  const lean =
    motion === 'stomp'
      ? 32
      : motion === 'bite'
        ? 14
        : motion === 'hurt'
          ? -16
          : running
            ? stride * 3
            : motion === 'jump'
              ? -10
              : motion === 'fall'
                ? 8
                : 0;
  const loadMap = (seed: number, index = level.index) => {
    clear();
    setState(newAdventure(seed, index));
    setSeedText(String(seed));
    round.reset();
  };
  const continueGame = () => {
    clear();
    sound.unlock();
    if (state.won) setState(nextAdventure);
    else if (state.over) setState(retryAdventure);
    round.start();
  };
  return (
    <section
      className="game-play dachs-play adventure-play"
      data-biome={level.biome}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          clear();
          round.pause();
        }
      }}
    >
      <div className="adventure-heading">
        <span>
          {String(level.index + 1).padStart(2, '0')} / {level.name}
        </span>
        <span>{richText('games.adventureGame.randomAdventureSeed', { seed: level.seed })}</span>
      </div>
      <details className="adventure-map-options">
        <summary>{tr('games.adventureGame.mapSelectionReplayWithSeed')}</summary>
        <p>{tr('games.adventureGame.sameSeedAndSectionResults')}</p>
        <div className="game-actions">
          {BIOMES.map((b, i) => (
            <button
              key={b.id}
              disabled={playing}
              aria-pressed={level.biome === b.id}
              onClick={() => loadMap(level.seed, i)}
            >
              {b.name}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!playing && /^\d{1,10}$/.test(seedText) && Number(seedText) <= 4294967295)
              loadMap(Number(seedText));
          }}
        >
          <label>
            {tr('games.adventureGame.mapSeed')}{' '}
            <input
              aria-label={tr('games.adventureGame.mapSeed')}
              inputMode="numeric"
              pattern="[0-9]{1,10}"
              required
              value={seedText}
              disabled={playing}
              onChange={(e) => setSeedText(e.target.value)}
            />
          </label>
          <button
            disabled={playing || !/^\d{1,10}$/.test(seedText) || Number(seedText) > 4294967295}
          >
            {tr('games.adventureGame.generateWithSeed')}
          </button>
          <button type="button" disabled={playing} onClick={() => loadMap(randomAdventureSeed())}>
            {tr('games.adventureGame.newRandomMap')}
          </button>
        </form>
        {playing && <p>{tr('games.adventureGame.pauseToChangeTheMap')}</p>}
      </details>
      <Stats score={state.score} best={best} bestLabel={tr('games.adventureGame.maximumDistanceM')}>
        <div>
          <span>{tr('games.adventureGame.health')}</span>
          <strong
            data-testid="adventure-health"
            aria-label={tr('games.adventureGame.hp5', { health: state.health })}
          >
            {'♥'.repeat(state.health)}
            {'♡'.repeat(5 - state.health)}
          </strong>
        </div>
        <div>
          <span>{tr('games.adventureGame.progress')}</span>
          <strong>
            {Math.min(100, Math.floor(((state.furthest - 100) / (level.goal - 100)) * 100))}%
          </strong>
        </div>
      </Stats>
      <div
        ref={board}
        className="game-board dachs-board adventure-board"
        tabIndex={0}
        role="group"
        aria-label={tr('games.adventureGame.dachssAdventureGame')}
        data-seed={level.seed}
        data-level={level.index}
        data-x={Math.round(state.x)}
        data-y={Math.round(state.y)}
        data-camera={Math.round(camera)}
        data-motion={motion}
        data-facing={state.facing}
        data-checkpoint={state.checkpoint}
        data-boss={state.boss.mode}
        data-boss-health={state.boss.health}
        data-boss-x={Math.round(state.boss.x)}
        data-boss-y={Math.round(state.boss.y)}
        data-hitstop={state.hitstop > 0}
        onBlur={clear}
        onKeyUp={(e) => {
          const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
          if (
            [
              'ArrowLeft',
              'ArrowRight',
              'a',
              'd',
              ' ',
              'ArrowUp',
              'w',
              'j',
              'x',
              'p',
              'ArrowDown',
              's',
              'm',
            ].includes(key)
          ) {
            e.stopPropagation();
            held.current.delete(key);
            syncDirection();
          }
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
          const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
          if (
            ![
              'ArrowLeft',
              'ArrowRight',
              'a',
              'd',
              ' ',
              'ArrowUp',
              'w',
              'j',
              'x',
              'p',
              'ArrowDown',
              's',
              'm',
            ].includes(key)
          )
            return;
          e.preventDefault();
          e.stopPropagation();
          if (!active) return;
          sound.unlock();
          if (key === 'm') {
            if (!e.repeat) sound.toggle();
            return;
          }
          if (key === 'p') {
            if (e.repeat || state.over) return;
            clear();
            if (round.phase === 'paused') round.start();
            else round.pause();
            return;
          }
          if (!playing) {
            if (key === ' ' && !e.repeat) continueGame();
            return;
          }
          held.current.add(key);
          syncDirection();
          if (!e.repeat && ['ArrowUp', 'w'].includes(key)) action('jump');
          if (!e.repeat && [' ', 'j', 'x'].includes(key)) action('bite');
          if (!e.repeat && ['ArrowDown', 's'].includes(key)) action('stomp');
        }}
        onPointerDown={() => board.current?.focus()}
      >
        <svg
          viewBox={`0 0 ${width} ${ADVENTURE_HEIGHT}`}
          role="img"
          aria-label={tr('games.adventureGame.exploreLeftAndRightJump')}
        >
          <g
            className="adventure-impact-camera"
            transform={`translate(${Math.sin(state.impact * 140) * state.impact * 16},${Math.cos(state.impact * 170) * state.impact * 8})`}
          >
            <AdventureScenery
              biome={level.biome}
              camera={camera}
              width={width}
              elapsed={state.elapsed}
            />
            <g transform={`translate(${-camera},0)`}>
              <AdventureTerrain state={state} />
              {state.pickups
                .filter((p) => !p.taken)
                .map((p) => (
                  <g
                    key={p.id}
                    className="adventure-treat"
                    transform={`translate(${p.x},${FLOOR - p.y + Math.sin(state.elapsed * 3 + p.id) * 3}) rotate(-25)`}
                  >
                    <title>{tr('games.adventureGame.snack25Points')}</title>
                    <path d="M-9 -4H9 M-9 4H9" strokeWidth="5" />
                    {[-11, 11].map((x) => (
                      <g key={x}>
                        <circle cx={x} cy="-4" r="4" />
                        <circle cx={x} cy="4" r="4" />
                      </g>
                    ))}
                  </g>
                ))}
              <AdventureEnemies state={state} />
              <AdventureBossView state={state} />
              <ellipse
                className="adventure-shadow"
                cx={state.x}
                cy={FLOOR + 3}
                rx={Math.max(12, 32 - state.y / 9)}
                ry="4"
              />
              <g
                transform={`translate(${state.x},${FLOOR - state.y}) scale(${state.facing},1)`}
                opacity={state.shield > 0 && Math.floor(state.elapsed * 14) % 2 ? 0.4 : 1}
              >
                {state.stomping && (
                  <path
                    className="adventure-stomp-trail"
                    d="M-24 -110v36M0 -120v36M24 -110v36M-17 8L0 24 17 8"
                  />
                )}
                {running && (
                  <path
                    className="adventure-dust"
                    d={`M-35 -3h-13 M-40 -10h${-8 - Math.abs(stride) * 10}`}
                  />
                )}
                <g
                  transform={`translate(${motion === 'bite' ? 10 : 0},${-bounce}) rotate(${lean}) scale(${motion === 'bite' ? '1.16,0.86' : running ? `1,${1 - Math.abs(stride) * 0.035}` : '1,1'})`}
                >
                  <DachsSprite frame={sprite} className="adventure-sprite" />
                </g>
                {state.attack > 0 && (
                  <g className="adventure-bite">
                    <path d="M46 -65Q104 -40 55 -12 M58 -59L69 -46 81 -46 M64 -23L73 -36 87 -35" />
                  </g>
                )}
              </g>
              {state.effects.map((e) => (
                <g
                  key={e.id}
                  className={`adventure-effect ${e.kind}`}
                  opacity={e.life / 0.4}
                  transform={`translate(${e.x},${FLOOR - e.y - (0.4 - e.life) * 45})`}
                >
                  <circle r={(0.4 - e.life) * 55 + 5} />
                  <path d="M-14 -14L-23 -23 M14 -14L23 -23 M-18 8L-29 12 M18 8L29 12" />
                  {['hit', 'stomp', 'boss', 'victory'].includes(e.kind) && (
                    <g className="adventure-impact-rays">
                      {Array.from({ length: 8 }, (_, i) => (
                        <path
                          key={i}
                          transform={`rotate(${i * 45})`}
                          d={`M${10 + (0.4 - e.life) * 65} 0h${(12 * e.life) / 0.4}`}
                        />
                      ))}
                      <path
                        className="adventure-impact-star"
                        d="M0 -25L6 -8 24 -17 12 0 26 10 7 9 0 28 -6 9 -25 16 -12 0 -26 -10 -7 -9Z"
                        opacity={Math.max(0, (e.life - 0.26) / 0.14)}
                      />
                    </g>
                  )}
                  {(e.kind === 'treat' ||
                    e.kind === 'boss' ||
                    e.kind === 'victory' ||
                    e.kind === 'hit' ||
                    e.kind === 'rest' ||
                    e.kind === 'stomp' ||
                    e.kind === 'switch') && (
                    <text y="-14" textAnchor="middle">
                      {e.kind === 'boss'
                        ? tr('games.adventureGame.hit')
                        : e.kind === 'victory'
                          ? tr('games.adventureGame.defeatGuardian500')
                          : e.kind === 'hit'
                            ? tr('games.adventureGame.pak')
                            : e.kind === 'rest'
                              ? tr('games.adventureGame.reachedShelter')
                              : e.kind === 'stomp'
                                ? tr('games.adventureGame.stomp75')
                                : e.kind === 'switch'
                                  ? tr('games.adventureGame.doorOpens')
                                  : '+25'}
                    </text>
                  )}
                </g>
              ))}
            </g>
          </g>
          <g className="adventure-route" transform={`translate(18,20)`}>
            <path d={`M0 0H${width - 36}`} />
            <circle cx={(width - 36) * Math.min(1, state.x / level.goal)} r="4" />
          </g>
          {state.boss.mode !== 'dormant' && (
            <g className="adventure-boss-hud" transform={`translate(${width / 2 - 145},38)`}>
              <rect x="-12" y="-18" width="314" height="73" rx="8" className="boss-panel" />
              <text x="145" y="0" textAnchor="middle">
                {level.arena.name}{' '}
                {state.boss.health === 0 ? tr('games.adventureGame.defeated') : '· BOSS'}
              </text>
              <rect y="10" width="290" height="7" rx="3" className="boss-health-track" />
              <rect
                y="10"
                width={(290 * state.boss.health) / state.boss.maxHealth}
                height="7"
                rx="3"
                className="boss-health-fill"
              />
              <text x="145" y="39" textAnchor="middle">
                {state.boss.health === 0
                  ? tr('games.adventureGame.exitOpened')
                  : state.boss.mode === 'windup'
                    ? state.boss.cycle % 2 === 0
                      ? tr('games.adventureGame.chargeWarningJumpToAvoid')
                      : tr('games.adventureGame.leapWarningAvoidTheLanding')
                    : state.boss.mode === 'recover'
                      ? tr('games.adventureGame.vulnerabilitySpaceKickHeadStomp')
                      : tr('games.adventureGame.spaceKickHeadStompDeals')}
              </text>
            </g>
          )}
          {(round.phase !== 'playing' || state.over) && (
            <g className="adventure-overlay">
              <rect x={width / 2 - 168} y="102" width="336" height="118" rx="8" />
              <text x={width / 2} y="141" textAnchor="middle" className="adventure-overlay-title">
                {state.won
                  ? tr('games.adventureGame.passed', { name: level.name })
                  : state.over
                    ? tr('games.adventureGame.takeABreakAndContinue')
                    : round.phase === 'paused'
                      ? tr('games.adventureGame.adventurePausedTemporarily')
                      : level.name}
              </text>
              <text x={width / 2} y="171" textAnchor="middle">
                {state.over
                  ? tr('games.adventureGame.snackAndBattleScorePoints', { score: state.score })
                  : tr('games.adventureGame.moveJumpSpaceWaterStep')}
              </text>
              <text x={width / 2} y="195" textAnchor="middle">
                {state.won
                  ? tr('games.adventureGame.spaceStartNextStage')
                  : state.over
                    ? tr('games.adventureGame.spaceRetryFromLastShelter')
                    : round.phase === 'paused'
                      ? tr('games.adventureGame.spacePContinue')
                      : tr('games.adventureGame.spaceStartAdventure')}
              </text>
            </g>
          )}
        </svg>
      </div>
      <p className="dachs-help">
        {tr('games.adventureGame.aDMoveWJump')}
        <br />
        {richText('games.adventureGame.enemiesBelowAutoStep75', { hint: level.hint })}
      </p>
      <div className="game-actions dachs-touch-controls adventure-controls">
        {([-1, 1] as const).map((direction) => (
          <button
            key={direction}
            disabled={!playing}
            aria-label={
              direction < 0
                ? tr('games.adventureGame.moveLeft')
                : tr('games.adventureGame.moveRight')
            }
            onPointerDown={(e) => {
              e.preventDefault();
              board.current?.focus();
              e.currentTarget.setPointerCapture(e.pointerId);
              pointers.current.set(e.pointerId, direction);
              syncDirection();
            }}
            onPointerUp={releaseDirection}
            onPointerCancel={releaseDirection}
            onLostPointerCapture={releaseDirection}
            onClick={(e) => {
              if (e.detail === 0 && playing) {
                setState((s) => stepAdventure(s, 0.05, { direction }));
                board.current?.focus();
              }
            }}
          >
            {direction < 0
              ? tr('games.adventureGame.moveLeft2')
              : tr('games.adventureGame.moveRight2')}
          </button>
        ))}
        {(['jump', 'bite', 'stomp'] as const).map((kind) => (
          <button
            key={kind}
            disabled={!playing}
            onPointerDown={(e) => {
              e.preventDefault();
              action(kind);
            }}
            onClick={(e) => {
              if (e.detail === 0) action(kind);
            }}
          >
            {kind === 'jump'
              ? tr('games.adventureGame.jumpUp')
              : kind === 'bite'
                ? tr('games.adventureGame.waterAttack')
                : tr('games.adventureGame.stepDown')}
          </button>
        ))}
      </div>
      <AdventureRoundStatus state={state} phase={round.phase} continueGame={continueGame} />
      <button
        className="adventure-sound"
        aria-pressed={!sound.muted}
        onClick={() => {
          sound.toggle();
          board.current?.focus();
        }}
      >
        {richText('games.adventureGame.soundEffectM', {
          value1: sound.muted ? tr('games.adventureGame.off') : tr('games.adventureGame.on'),
        })}
      </button>
      <RoundControls
        round={{
          ...round,
          start: () => {
            sound.unlock();
            round.start();
          },
        }}
        over={state.over}
        restart={() => {
          clear();
          setState(newAdventure(level.seed, level.index));
        }}
      />
    </section>
  );
}
