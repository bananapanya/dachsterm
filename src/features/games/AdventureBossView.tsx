import { ADVENTURE_FLOOR as FLOOR, type Adventure } from './adventureEngine';
export function AdventureBossView({ state }: { state: Adventure }) {
  const b = state.boss;
  if (b.health === 0) return null;
  return (
    <g className={`adventure-boss ${state.level.biome} ${b.mode}`} data-mode={b.mode}>
      <ellipse className="adventure-shadow" cx={b.x} cy="303" rx={65 - b.y / 8} ry="8" />
      {b.mode === 'windup' && (
        <path className="boss-danger-zone" d={`M${b.x} 298h${b.direction * 290}`} />
      )}
      <g transform={`translate(${b.x},${FLOOR - b.y}) scale(${b.direction},1)`}>
        <g
          className="boss-body"
          opacity={b.shield > 0 && Math.floor(state.elapsed * 24) % 2 ? 0.5 : 1}
        >
          <path className="boss-leg" d="M-42 -15l-7 14h20l7 -14M21 -15l8 14h20l-7 -17" />
          <path
            className="boss-shell"
            d="M-60 -15q-10 -48 29 -62q50 -21 81 25l16 10v25Q0 8 -60 -15Z"
          />
          <path
            className="boss-armor"
            d="M-54 -43l18 -18 23 4 22 -12 23 15 -7 18 -22 4 -15 -8 -23 12Z"
          />
          {state.level.biome === 'forest' ? (
            <path
              className="boss-crown"
              d="M-42 -65q-20 -30 -2 -37l15 20q10 -34 25 -25l-2 25q31 -23 39 -9l-17 20Z"
            />
          ) : state.level.biome === 'ruins' ? (
            <path className="boss-crown" d="M-43 -67v-23h17v9h18v-18H9v22h18v-9h14v27Z" />
          ) : state.level.biome === 'cave' ? (
            <path
              className="boss-crown"
              d="M-45 -64l-9 -27 13 -17 14 35 8 -41 19 8 9 27 20 -24 15 22 -17 20Z"
            />
          ) : (
            <path
              className="boss-crown"
              d="M-41 -64l-10 -28 20 11 10 -24 16 24 16 -21 10 28 21 -11 -7 24Z"
            />
          )}
          <path className="boss-face" d="M30 -53q25 -4 30 16l17 3v20H39L24 -28Z" />
          <path className="boss-tusk" d="M48 -17q15 -3 13 -20q16 24 -9 28" />
          <path className="boss-eye" d="M42 -39l10 3" />
          <path
            className="boss-detail"
            d="M-48 -22l16 -5m4 10 16 -5m1 -25 10 10 12 -10M-21 -61l4 15"
          />
        </g>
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
