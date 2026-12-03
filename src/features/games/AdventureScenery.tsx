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
      <g className="adventure-weather">
        {Array.from({ length: 14 }, (_, i) => {
          const drift = biome === 'snow' ? 21 : -7;
          const x =
            (((i * 103 - camera * 0.32 + elapsed * drift) % (width + 10)) + width + 10) %
            (width + 10);
          const y = 24 + ((i * 39 + elapsed * (biome === 'snow' ? 19 : 4)) % 252);
          return <circle key={i} cx={x} cy={y} r={1 + (i % 2)} />;
        })}
      </g>
    </g>
  );
}
