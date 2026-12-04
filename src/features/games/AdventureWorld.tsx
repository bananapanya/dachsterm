import { CreatureSprite } from './CreatureSprite';
import { PawStamp } from './AdventureHud';
import { AdventureGround, AdventureObstacles } from './AdventureGround';
import { richText, tr } from '../../lib/i18n';
import { ADVENTURE_FLOOR as FLOOR, platformAvailable, type Adventure } from './adventureEngine';
import { platformPosition, ventPhase } from './adventureLevels';

export function AdventureTerrain({ state }: { state: Adventure }) {
  const level = state.level;
  return (
    <>
      <AdventureGround level={level} />
      {level.platforms.map((original) => {
        const p = platformPosition(original, state.elapsed);
        const visible = platformAvailable(original, state);
        const cracking = state.crumbling[p.id] !== undefined;
        return (
          <g
            key={p.id}
            className={`adventure-platform ${p.kind}`}
            opacity={visible ? 1 : 0.16}
            data-platform={p.id}
            data-available={visible}
          >
            {p.kind === 'moving' && (
              <path
                className="adventure-track"
                d={`M${original.x - (p.travel ?? 0)} ${FLOOR - p.y + 25}h${(p.travel ?? 0) * 2 + p.width}`}
                strokeDasharray="3 6"
              />
            )}
            <rect x={p.x} y={FLOOR - p.y} width={p.width} height="13" rx="3" />
            <path
              className="adventure-platform-top"
              d={`M${p.x + 4} ${FLOOR - p.y + 2}h${p.width - 8}`}
            />
            <path
              className="adventure-platform-underside"
              d={`M${p.x + 7} ${FLOOR - p.y + 14}l12 10h${p.width - 38}l12 -10`}
            />
            {p.kind === 'moving' && (
              <text x={p.x + p.width / 2} y={FLOOR - p.y + 10} textAnchor="middle">
                ↔
              </text>
            )}
            {p.kind === 'crumble' && (
              <path
                d={`M${p.x + 30} ${FLOOR - p.y}l8 5 -4 8m35 -13l-7 6 10 7${cracking ? 'm20 -13l-10 7 8 6' : ''}`}
              />
            )}
          </g>
        );
      })}
      <AdventureObstacles level={level} />
      {level.vents.map((p) => {
        const phase = ventPhase(state.elapsed, p.phase);
        return (
          <g
            key={p.x}
            className={`adventure-vent ${phase}`}
            transform={`translate(${p.x},300)`}
            data-vent={phase}
          >
            <title>{tr('games.adventureWorld.steamVentEruptsAfterWarning')}</title>
            <path d="M-25 0l6 -9h38l6 9Z" />
            <text y="-20" textAnchor="middle">
              {phase === 'warning' ? '!' : phase === 'quiet' ? '···' : ''}
            </text>
            {phase === 'active' && (
              <>
                <path d="M-20 -10Q-35 -40 -15 -85M0 -10Q-12 -42 4 -100M20 -10Q35 -45 17 -85" />
                <path d="M-20 -10H20L30 -80H-30Z" className="adventure-steam" />
              </>
            )}
          </g>
        );
      })}
      {level.gates.map((g) => (
        <g key={g.id} className="adventure-gate" data-open={state.switches.includes(g.id)}>
          <g transform={`translate(${g.switchX},300)`}>
            <path d="M0 0V-45M-12 0H12" />
            <circle cy="-48" r="10" />
            <text y="-72" textAnchor="middle">
              {state.switches.includes(g.id)
                ? tr('games.adventureWorld.opened')
                : tr('games.adventureWorld.jumpWithSpace')}
            </text>
          </g>
          <path className="adventure-wire" d={`M${g.switchX} 298H${g.x}`} />
          {!state.switches.includes(g.id) && (
            <g transform={`translate(${g.x},300)`}>
              <rect x="-12" y="-180" width="24" height="180" />
              <path d="M-10 -160H10M-10 -130H10M-10 -100H10M-10 -70H10M-10 -40H10" />
            </g>
          )}
        </g>
      ))}
      {level.checkpoints.map((x) => (
        <g
          key={x}
          className="adventure-checkpoint"
          transform={`translate(${x},${FLOOR})`}
          data-reached={state.checkpoint >= x}
        >
          <path className="shelter-roof" d="M-28 -28l28 -27 28 27 -5 4 -23 -22 -23 22Z" />
          <path d="M-22 -25L0 -44l22 19V0H9v-12a9 9 0 0 0 -18 0V0h-13Z" />
          <path d="M20 -28v-53l25 7 -25 9" />

          <text y="-98" textAnchor="middle">
            {state.checkpoint >= x
              ? tr('games.adventureWorld.saveComplete')
              : tr('games.adventureWorld.shelter')}
          </text>
        </g>
      ))}
      <g className="adventure-arena" aria-hidden="true">
        <path
          className="arena-floor"
          d={`M${level.arena.start} 312h${level.arena.end - level.arena.start}v48H${level.arena.start}Z`}
        />
        {[level.arena.start, level.arena.end].map((x) => (
          <g key={x} transform={`translate(${x},300)`}>
            <path
              className="arena-pillar"
              d="M-22 0v-133l8 -10v-21H14v21l8 10V0ZM-29 -166v-11h58v11Z"
            />
            <path className="arena-rune" d="M0 -138l10 16 -10 16 -10 -16ZM0 -99v55m-10 -30h20" />
            <circle className="arena-beacon" cy="-192" r="10" />
            {state.boss.health > 0 && state.boss.mode !== 'dormant' && (
              <path className="arena-barrier" d="M0 -155V0m-7 -150V0m14 -150V0" />
            )}
          </g>
        ))}
        <text
          x={(level.arena.start + level.arena.end) / 2}
          y="143"
          textAnchor="middle"
          className="arena-name"
        >
          {level.arena.name}
        </text>
        <path className="arena-sigil" d={`M${level.arena.bossX - 70} 326l70 -13 70 13 -70 17Z`} />
      </g>
      <g className="adventure-home" transform={`translate(${level.goal},${FLOOR})`}>
        <path d="M-40 0V-90Q0 -135 40 -90V0M-25 0V-87Q0 -110 25 -87V0" />
        <text y="-135" textAnchor="middle">
          {state.boss.health > 0 ? tr('games.adventureWorld.defeatTheGuardian') : 'NEXT →'}
        </text>
      </g>
    </>
  );
}
export { AdventureBossView } from './AdventureBossView';
type ActorLayerProps = { state: Adventure; inView: (x: number) => boolean };
export function AdventurePickups({ state, inView }: ActorLayerProps) {
  return (
    <>
      {state.pickups
        .filter((p) => !p.taken && inView(p.x))
        .map((p) => (
          <g
            key={p.id}
            className="adventure-treat"
            transform={`translate(${p.x},${FLOOR - p.y + Math.sin(state.elapsed * 3 + p.id) * 3}) rotate(-25)`}
          >
            {p.stamp ? (
              <g className="trail-stamp" transform="rotate(25)">
                <title>{tr('games.adventureGame.stampReward')}</title>
                <path
                  className="stamp-ribbon"
                  d="M-9 7l-3 16 7 -4 4 5 3 -15 6 14 3 -6 6 1 -7 -16Z"
                />
                <circle r="15" />
                <circle className="stamp-rim" r="12" />
                <PawStamp />
              </g>
            ) : (
              <g>
                <title>{tr('games.adventureGame.snack25Points')}</title>
                <path d="M-7 -4Q-15 -13 -17 -5q-2 4 3 6q-1 8 6 6l3 -4H6q7 8 10 1q2 -4 -2 -6q2 -7 -5 -6L6 -4Z" />
              </g>
            )}
          </g>
        ))}
    </>
  );
}
export function AdventureEnemies({ state, inView }: ActorLayerProps) {
  return (
    <>
      {state.enemies
        .filter((e) => e.alive && inView(e.x))
        .map((e) => (
          <g
            key={e.id}
            className={`adventure-enemy ${e.kind} ${e.mode}`}
            data-kind={e.kind}
            data-enemy={e.id}
            transform={`translate(${e.x},${FLOOR - e.y}) scale(${e.direction},1)`}
          >
            <title>
              {richText('games.adventureWorld.wetness50PointsStep75', {
                value1:
                  e.kind === 'spike'
                    ? tr('games.adventureWorld.thornMonster')
                    : e.kind === 'hopper'
                      ? tr('games.adventureWorld.jumpSlime')
                      : e.kind === 'bat'
                        ? tr('games.adventureWorld.caveBat')
                        : tr('games.adventureWorld.chargeTheWildBoar'),
              })}
            </title>
            <g
              className="trail-creature-motion"
              transform={`scale(1,${e.mode === 'windup' ? 0.83 : 1 + Math.sin(state.elapsed * (e.mode === 'charge' ? 26 : 10) + e.id) * 0.055})`}
            >
              <CreatureSprite
                kind={e.kind}
                width={e.kind === 'bat' ? 85 : e.kind === 'boar' ? 78 : 62}
                height={e.kind === 'bat' ? 45 : 52}
              />
            </g>
            {e.mode === 'windup' && (
              <text y="-53" textAnchor="middle">
                !
              </text>
            )}
            {e.mode === 'charge' && <path d="M-40 -9h-14M-38 -20h-18" />}
          </g>
        ))}
    </>
  );
}
