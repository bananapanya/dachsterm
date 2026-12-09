import { memo } from 'react';
import { SNACK_FLOOR } from './dachsEngines';

export const SnackScenery = memo(function SnackScenery({
  width,
  course,
}: {
  width: number;
  course: number;
}) {
  const night = course === 2;
  return (
    <g aria-hidden="true" className="snack-landscape">
      {night ? (
        <g className="snack-sky-detail">
          <path d={`M${width - 60} 50a23 23 0 1 0 23 29a27 27 0 0 1 -23 -29Z`} />
          {Array.from({ length: 9 }, (_, i) => (
            <path
              key={i}
              d={`M${(width * (i + 0.5)) / 9} ${57 + ((i * 29) % 68)}l2 4 4 2 -4 2 -2 4 -2 -4 -4 -2 4 -2Z`}
            />
          ))}
        </g>
      ) : (
        <circle className="snack-sky-detail" cx={width - 75} cy="77" r="27" />
      )}
      <path
        className="snack-far-hill"
        d={`M0 233Q${width * 0.23} 111 ${width * 0.51} 224T${width} 189V325H0Z`}
      />
      <path
        className="snack-near-hill"
        d={`M0 265Q${width * 0.28} 183 ${width * 0.59} 257T${width} 229V325H0Z`}
      />
      {course === 0 && (
        <g className="snack-fence">
          <path d={`M0 280H${width}M0 294H${width}`} />
          {Array.from({ length: Math.ceil(width / 41) }, (_, i) => (
            <path key={i} d={`M${i * 41 + 8} 306v-35l3 -4 3 4v35Z`} />
          ))}
        </g>
      )}
      {course === 1 &&
        [40, width - 46].map((x) => (
          <g key={x} transform={`translate(${x} 238)`} className="snack-tree">
            <path d="M-5 69l3-77h5l4 77Z" />
            <path d="M-30 -5c-23 -2 -25 -31 -8 -41 -3 -23 24 -36 42 -25 17 -16 46 -1 43 21 26 14 17 43 -4 46Z" />
            <g className="snack-apples">
              <circle cx="-25" cy="-28" r="5" />
              <circle cx="6" cy="-47" r="5" />
              <circle cx="29" cy="-22" r="5" />
            </g>
          </g>
        ))}
      <g className="snack-canopy">
        <path d={`M0 7Q${width / 2} 44 ${width} 7`} />
        {Array.from({ length: Math.ceil(width / 65) }, (_, i) => {
          const x = i * 65 + 20;
          const y = 7 + 74 * (x / width) * (1 - x / width);
          return night ? (
            <g key={i} transform={`translate(${x} ${y})`}>
              <path d="M0 0v6" />
              <rect x="-6" y="6" width="12" height="13" rx="4" />
            </g>
          ) : (
            <path key={i} d={`M${x} ${y}l7 11 7 -10Z`} />
          );
        })}
      </g>
      <g className="snack-floor">
        <rect y={SNACK_FLOOR} width={width} height="35" />
        <path d={`M0 ${SNACK_FLOOR}H${width} M0 ${SNACK_FLOOR + 20}H${width}`} />
        <path d={`M0 ${SNACK_FLOOR + 12}H${width}`} strokeDasharray="8 8" />
      </g>
    </g>
  );
});
