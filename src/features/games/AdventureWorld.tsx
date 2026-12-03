import { CreatureSprite } from './CreatureSprite';
import { useId } from 'react';
import { richText, tr } from '../../lib/i18n';
import { ADVENTURE_FLOOR as FLOOR, platformAvailable, type Adventure } from './adventureEngine';
import terrain from '../../assets/adventure/terrain.webp';
import { BIOMES, groundSegments, platformPosition, ventPhase } from './adventureLevels';

export function AdventureTerrain({ state }: { state: Adventure }) {
  const level = state.level;
  const soil = useId();
  return (
    <>
      <defs>
        <pattern
          id={soil}
          x="0"
          y={FLOOR}
          width="280"
          height="70"
          patternUnits="userSpaceOnUse"
          viewBox={`0 ${(level.index % BIOMES.length) * 160} 640 160`}
          overflow="hidden"
        >
          <image href={terrain} width="640" height="640" />
        </pattern>
        <pattern
          id={soil + '-deep'}
          x="0"
          y={FLOOR + 60}
          width="280"
          height="60"
          patternUnits="userSpaceOnUse"
          viewBox={`0 ${(level.index % BIOMES.length) * 160 + 75} 640 66`}
          preserveAspectRatio="none"
          overflow="hidden"
        >
          <image href={terrain} width="640" height="640" />
        </pattern>
      </defs>
      {groundSegments(level).map((g) => (
        <g key={g.x} className="adventure-ground">
          <rect x={g.x} y={FLOOR} width={g.end - g.x} height="60" fill={`url(#${soil})`} />
          <rect
            x={g.x}
            y={FLOOR + 60}
            width={g.end - g.x}
            height="60"
            fill={`url(#${soil}-deep)`}
          />
          <path className="trail-lip" d={`M${g.x} ${FLOOR}H${g.end}`} />
        </g>
      ))}
      {level.gaps.map((g) => (
        <g key={g.x} className="adventure-gap">
          <rect className="trail-abyss" x={g.x} y={FLOOR + 2} width={g.width} height="58" />
          <path d={`M${g.x + g.width / 2 - 9} 339l9 6 9 -6`} />
          <text x={g.x + g.width / 2} y="333" textAnchor="middle">
            {level.biome === 'ruins'
              ? tr('games.adventureWorld.waterPath')
              : tr('games.adventureWorld.cliffside')}
          </text>
        </g>
      ))}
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
      {level.spikes.map((s) => (
        <g className="adventure-spikes" key={s.x}>
          <title>{tr('games.adventureWorld.avoidThornsAndJump')}</title>
          {Array.from({ length: Math.ceil(s.width / 15) }, (_, i) => (
            <path key={i} d={`M${s.x + i * 15} ${FLOOR}l7 -22 8 22Z`} />
          ))}
        </g>
      ))}
      {level.springs.map((x) => (
        <g key={x} className="adventure-spring" transform={`translate(${x},${FLOOR})`}>
          <title>{tr('games.adventureWorld.roundMushroomStepToJump')}</title>
          <path d="M-8 0V-13H8V0 M-25 -12Q-23 -42 0 -42Q23 -42 25 -12Z" />
          <path d="M-7 -23l7 -8 7 8M0 -31v15" />
          <text y="-52" textAnchor="middle">
            {tr('games.adventureWorld.plop')}
          </text>
        </g>
      ))}
      {level.ice.map((p) => (
        <g key={p.x} className="adventure-ice">
          <rect x={p.x} y="298" width={p.width} height="10" />
          <path d={`M${p.x + 20} 305l35 -7m35 7 35 -7m35 7 35 -7m35 7 35 -7`} />
          <text x={p.x + p.width / 2} y="325" textAnchor="middle">
            {tr('games.adventureWorld.slipperyIce')}
          </text>
        </g>
      ))}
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
export function AdventureEnemies({ state }: { state: Adventure }) {
  return (
    <>
      {state.enemies
        .filter((e) => e.alive)
        .map((e) => (
          <g
            key={e.id}
            className={`adventure-enemy ${e.kind} ${e.mode}`}
            data-kind={e.kind}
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
