import { useId, useMemo } from 'react';
import forest from '../../assets/adventure/forest.webp';
import ruins from '../../assets/adventure/ruins.webp';
import cave from '../../assets/adventure/cave.webp';
import snow from '../../assets/adventure/snow.webp';
import type { Biome } from './adventureLevels';

const panoramas = { forest, ruins, cave, snow };
export function AdventureScenery({
  biome,
  camera,
  end,
  width,
  elapsed,
}: {
  biome: Biome;
  camera: number;
  end: number;
  width: number;
  elapsed: number;
}) {
  // The painting spans the entire run with a slower pan than the playing field.
  const span = Math.max(width + 420, 1450);
  const offset = (span - width) * Math.min(1, camera / Math.max(1, end - width));
  const weather = useId();
  const period = width + 10;
  const particles = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => (
        <circle key={i} cx={(i * 103) % period} cy={(i * 39) % 252} r={1 + (i % 2)} />
      )),
    [period],
  );
  const dx = (elapsed * (biome === 'snow' ? 21 : -7) - camera * 0.32) % period;
  const dy = (elapsed * (biome === 'snow' ? 19 : 4)) % 252;
  return (
    <g aria-hidden="true" className="adventure-landscape">
      <image
        href={panoramas[biome]}
        x={-offset}
        y="0"
        width={span}
        height="360"
        preserveAspectRatio="xMidYMid slice"
      />
      <rect className="trail-haze" width={width} height="360" />
      <defs>
        <pattern
          id={weather}
          patternUnits="userSpaceOnUse"
          width={period}
          height="252"
          patternTransform={`translate(${dx},${24 + dy})`}
        >
          <g className="adventure-weather">{particles}</g>
        </pattern>
      </defs>
      <rect y="24" width={width} height="252" fill={`url(#${weather})`} />
    </g>
  );
}
