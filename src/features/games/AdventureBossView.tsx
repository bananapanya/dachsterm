import { CreatureSprite } from './CreatureSprite';
import { GuardianAttackView } from './GuardianAttackView';
import { ADVENTURE_FLOOR as FLOOR, type Adventure } from './adventureEngine';
export function AdventureBossView({ state }: { state: Adventure }) {
  const b = state.boss;
  if (b.health === 0) return null;
  return (
    <g className={`adventure-boss ${state.level.biome} ${b.mode}`} data-mode={b.mode}>
      <ellipse className="adventure-shadow" cx={b.x} cy="303" rx={65 - b.y / 8} ry="8" />
      <GuardianAttackView boss={b} />
      <g transform={`translate(${b.x},${FLOOR - b.y}) scale(${b.direction},1)`}>
        <g
          className="boss-body"
          transform={
            b.mode === 'windup'
              ? 'scale(1.04,.91)'
              : b.mode === 'recover'
                ? 'rotate(6) scale(1,.90)'
                : b.mode === 'charge'
                  ? 'rotate(4) scale(1.09,.87)'
                  : undefined
          }
          opacity={b.shield > 0 && Math.floor(state.elapsed * 24) % 2 ? 0.5 : 1}
        >
          <CreatureSprite kind={state.level.biome} width={144} height={108} />
        </g>
        {state.trail !== 'easy' && b.mode !== 'recover' && b.mode !== 'dormant' && (
          <path
            className="guardian-armor"
            d="M-61 -48q4 -32 27 -39l-2 -12 13 8 12 -2 5 -11 9 11 15 2 11 -9 1 15q23 7 31 36"
          />
        )}
        {b.mode === 'windup' && (
          <text y="-120" textAnchor="middle" className="boss-warning">
            !
          </text>
        )}
        {b.mode === 'recover' && (
          <g className="boss-dizzy">
            <path d="M-20 -101h8m-4 -4v8M13 -98h8m-4 -4v8" />
            <ellipse cy="-98" rx="35" ry="8" />
          </g>
        )}
        {b.mode === 'charge' && (
          <path className="boss-speed" d="M-76 -17h-25M-80 -33h-36M-71 -49h-20" />
        )}
      </g>
    </g>
  );
}
