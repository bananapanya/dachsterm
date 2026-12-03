import { ADVENTURE_FLOOR as FLOOR } from './adventureEngine';
import { guardianHazards, type Guardian } from './adventureGuardian';

export function GuardianAttackView({ boss: b }: { boss: Guardian }) {
  const warning = b.mode === 'windup';
  if (b.move === 'charge' && warning) {
    const length = Math.abs(b.targetX - b.fromX);
    return (
      <g
        className="guardian-warning"
        transform={`translate(${b.fromX},${FLOOR - 5}) scale(${b.direction},1)`}
      >
        <rect x="0" y="-8" width={length} height="12" rx="4" />
        {Array.from({ length: Math.floor(length / 37) }, (_, i) => (
          <path key={i} d={`M${i * 37 + 8} -12l9 10 -9 4`} />
        ))}
      </g>
    );
  }
  if (b.move === 'leap' && (warning || b.mode === 'leap')) {
    return (
      <g className="guardian-warning">
        <path
          className="leap-arc"
          d={`M${b.fromX} ${FLOOR - 32}Q${(b.fromX + b.targetX) / 2} -12 ${b.targetX} ${FLOOR - 10}`}
        />
        <ellipse cx={b.targetX} cy={FLOOR - 3} rx="64" ry="8" />
        <path d={`M${b.targetX - 9} ${FLOOR - 28}l9 11 9 -11`} />
      </g>
    );
  }
  return (
    <g>
      {guardianHazards(b).map((h, index) => (
        <g
          key={index}
          transform={`translate(${h.x},${FLOOR - h.y})`}
          className={h.active ? 'guardian-hazard' : 'guardian-warning'}
        >
          {!h.active ? (
            <>
              <ellipse cy="-3" rx={h.halfWidth} ry="6" />
              <path d={`M${-h.halfWidth} -7v-9m${h.halfWidth * 2} 9v-9M-5 -22l5 6 5 -6`} />
            </>
          ) : b.move === 'roots' ? (
            <>
              <path d="M-25 0q15 -16 11 -42q11 8 9 19q13 -13 13 -34q14 25 -1 47l17 -12 -9 22Z" />
              <path className="hazard-glint" d="M-12 -4q11 -8 17 -25" />
            </>
          ) : b.move === 'flood' ? (
            <>
              <path
                d={`M${-h.halfWidth} -245h${h.halfWidth * 2}l-6 217 8 25q-25 -8 -39 0q-18 -9 ${-h.halfWidth + 30} 0Z`}
              />
              <path
                className="hazard-glint"
                d="M-13 -230v88m24 -67v110M1 -81v58m-23 10 -14 -6m54 9 12 -6"
              />
            </>
          ) : b.move === 'quake' ? (
            <>
              <path d="M-22 0l6 -18 7 6L0 -36l8 22 6 -8 9 22Z" />
              <path className="hazard-glint" d="M0 -28v18m-13 4 7 -4" />
            </>
          ) : (
            <>
              <circle cy="-20" r="20" />
              <path className="hazard-glint" d="M-9 -28q4 -7 12 -7m3 11 -7 8 7 5" />
            </>
          )}
        </g>
      ))}
    </g>
  );
}
