import { tr } from '../../lib/i18n';
import { ADVENTURE_FLOOR as FLOOR, type AdventureEffect } from './adventureEngine';

function effectLabel(kind: Exclude<AdventureEffect['kind'], 'dust' | 'warning'>) {
  if (kind === 'stamp') return '+100';
  if (kind === 'treat') return '+25';
  if (kind === 'hurt') return '−1 ♥';
  const labels = {
    guard: 'games.adventureGame.deflected',
    boss: 'games.adventureGame.hit',
    victory: 'games.adventureGame.defeatGuardian500',
    hit: 'games.adventureGame.pak',
    rest: 'games.adventureGame.reachedShelter',
    stomp: 'games.adventureGame.stomp75',
    switch: 'games.adventureGame.doorOpens',
  } as const;
  return tr(labels[kind]);
}
export function AdventureEffects({ effects }: { effects: AdventureEffect[] }) {
  return (
    <>
      {effects.map((e) => (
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
          {e.kind !== 'dust' && e.kind !== 'warning' && (
            <text y="-14" textAnchor="middle">
              {effectLabel(e.kind)}
            </text>
          )}
        </g>
      ))}
    </>
  );
}
