import { memo, useId } from 'react';
import { useTranslation } from '../../lib/i18n';
import terrain from '../../assets/adventure/terrain.webp';
import { ADVENTURE_FLOOR as FLOOR } from './adventureEngine';
import { BIOMES, groundSegments, type Level } from './adventureLevels';

export const AdventureGround = memo(function AdventureGround({ level }: { level: Level }) {
  const soil = useId();
  const tr = useTranslation();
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
    </>
  );
});

export const AdventureObstacles = memo(function AdventureObstacles({ level }: { level: Level }) {
  const tr = useTranslation();
  return (
    <>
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
    </>
  );
});
