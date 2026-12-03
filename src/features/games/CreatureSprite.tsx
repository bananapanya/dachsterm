import atlas from '../../assets/adventure/creatures.webp';
import type { Biome, EnemyKind } from './adventureLevels';

const frames = { forest: 0, ruins: 1, cave: 2, snow: 3, spike: 4, hopper: 5, bat: 6, boar: 7 };
export function CreatureSprite({
  kind,
  width,
  height,
}: {
  kind: Biome | EnemyKind;
  width: number;
  height: number;
}) {
  const frame = frames[kind];
  return (
    <svg
      aria-hidden="true"
      x={-width / 2}
      y={-height}
      width={width}
      height={height}
      viewBox={`${(frame % 4) * 256} ${Math.floor(frame / 4) * 256} 256 256`}
      preserveAspectRatio="none"
      overflow="hidden"
    >
      <image href={atlas} width="1024" height="512" />
    </svg>
  );
}
