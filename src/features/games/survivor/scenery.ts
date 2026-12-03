import { drawCell, loaded, type SurvivorArt } from './art';
import { regionForStage } from './regions';
import { VIEW, WORLD } from './content';
import type { ThemeDefinition } from '../../../themes/contract';
import type { SurvivorRun, Point } from './types';

export { REGIONS, regionForStage } from './regions';
/** Coordinate hash: decoration never consumes combat, loot or card random streams. */
export function sceneryHash(seed: number, x: number, y: number) {
  let h = (seed ^ Math.imul(x + 71, 374761393) ^ Math.imul(y + 19, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function createScenery(seed: number, stage: number) {
  const region = regionForStage(stage);
  const mapSeed = sceneryHash(seed, region.chapter, 907);
  const props: { x: number; y: number; variant: number; scale: number }[] = [];
  for (let y = 0; y < 20; y++)
    for (let x = 0; x < 20; x++) {
      const h = sceneryHash(mapSeed, x, y);
      props.push({
        x: x * 160 + 35 + (h % 90),
        y: y * 160 + 35 + ((h >>> 8) % 90),
        variant: h % 7,
        scale: 0.65 + ((h >>> 16) % 55) / 100,
      });
    }
  // Authored focal points and crossing routes, with bounded seed variation.
  const landmarks = [
    [1320, 1430],
    [1890, 1730],
    [650, 850],
    [2450, 730],
    [900, 2500],
    [2500, 2490],
  ].map(([x, y], i) => {
    const h = sceneryHash(mapSeed, i, 23);
    return { x: x + (h % 101) - 50, y: y + ((h >>> 8) % 101) - 50, variant: i % 3 };
  });
  return { ...region, mapSeed, props, landmarks, bend: (mapSeed % 361) - 180 };
}
type Scenery = ReturnType<typeof createScenery>;
const cache = new WeakMap<SurvivorRun, Scenery>();

function paintScenery(
  ctx: CanvasRenderingContext2D,
  run: SurvivorRun,
  theme: ThemeDefinition,
  cam: Point,
  viewport: { width: number; height: number },
  art: SurvivorArt,
) {
  let map = cache.get(run);
  if (!map || map.chapter !== Math.floor((run.stage.index - 1) / 3)) {
    map = createScenery(run.seed, run.stage.index);
    cache.set(run, map);
  }
  const t = theme.terminal;
  const accent = t[map.accent];
  // Bake opaque inks into the tile. Overlapping branches and crossing paths
  // then retain one silhouette instead of showing the layers underneath.
  const ink = (color: string, percent: number) =>
    `color-mix(in srgb, ${color} ${percent}%, ${t.background})`;
  const visible = (x: number, y: number, margin = 130) =>
    x >= cam.x - margin &&
    x <= cam.x + viewport.width + margin &&
    y >= cam.y - margin &&
    y <= cam.y + viewport.height + margin;
  ctx.save();
  ctx.fillStyle = ink(accent, map.biome === 3 ? 9 : 16);
  ctx.fillRect(cam.x, cam.y, viewport.width, viewport.height);
  if (loaded(art.terrain)) {
    // Mirror neighbouring tiles so the texture meets at the same edge on both sides.
    const flipX = Math.floor(cam.x / TILE) % 2,
      flipY = Math.floor(cam.y / TILE) % 2;
    ctx.save();
    ctx.translate(cam.x + flipX * TILE, cam.y + flipY * TILE);
    ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    ctx.globalAlpha = 0.8;
    drawCell(ctx, art.terrain, 2, map.biome, 0, 0, TILE);
    ctx.restore();
  }
  // Wide, quiet paths establish direction without introducing hidden collision walls.
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let route = 0; route < 3; route++) {
    if (map.biome === 1) {
      if (route === 0) ctx.ellipse(1600, 1600, 360, 240, 0, 0, Math.PI * 2);
      else if (route === 1) {
        ctx.moveTo(0, 1600);
        ctx.lineTo(3200, 1600);
      } else {
        ctx.moveTo(1600, 0);
        ctx.lineTo(1600, 3200);
      }
    } else if (map.biome === 2) {
      ctx.moveTo(route * 850, 0);
      ctx.bezierCurveTo(
        2600 - route * 300,
        1100 + map.bend,
        500 + route * 350,
        1900,
        1100 + route * 950,
        3200,
      );
    } else if (map.biome === 3) {
      ctx.moveTo(0, 600 + route * 900);
      ctx.bezierCurveTo(
        1000,
        300 + route * 900,
        1800,
        1900 + route * 500 + map.bend,
        3200,
        700 + route * 850,
      );
    } else if (route === 0) {
      ctx.moveTo(0, 1100);
      ctx.bezierCurveTo(1100, 2100 + map.bend, 2000, 1050, 3200, 2100);
    } else if (route === 1) {
      ctx.moveTo(1050, 0);
      ctx.bezierCurveTo(2200, 1200, 1100 + map.bend, 1900, 2000, 3200);
    } else {
      ctx.moveTo(0, 2600);
      ctx.bezierCurveTo(1200, 2100, 2200, 2900 + map.bend, 3200, 950);
    }
  }
  const pathColor = [t.yellow, t.brightBlack, t.cyan, t.blue][map.biome];
  ctx.globalAlpha = 0.15;
  ctx.lineWidth = map.biome === 2 ? 38 : 88;
  ctx.strokeStyle = ink(pathColor, 29);
  ctx.stroke();
  ctx.lineWidth -= 4;
  ctx.strokeStyle = ink(pathColor, map.biome === 3 ? 4 : 18);
  ctx.stroke();
  if (loaded(art.props)) {
    ctx.globalAlpha = 0.78;
    for (const p of map.props) {
      if (p.variant > 2 || !visible(p.x, p.y, 100)) continue;
      const size = (p.variant === 1 ? 76 : 48) * p.scale;
      drawCell(ctx, art.props, 4, map.biome, p.x - size / 2, p.y - size * 0.76, size);
    }
    for (const p of map.landmarks) {
      if (!visible(p.x, p.y, 160)) continue;
      const size = 122 + 10 * p.variant;
      drawCell(ctx, art.props, 4, map.biome + 4, p.x - size / 2, p.y - size * 0.76, size);
    }
  }
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 12;
  ctx.setLineDash([24, 8]);
  ctx.strokeRect(6, 6, WORLD.width - 12, WORLD.height - 12);
  ctx.restore();
}

const TILE = 512;
// At most twelve 512px tiles per live run (12 MiB RGBA), released with its weak key.
const tiles = new WeakMap<
  SurvivorRun,
  {
    chapter: number;
    theme: ThemeDefinition;
    artReady: number;
    images: Map<string, HTMLCanvasElement>;
  }
>();
export function drawScenery(
  ctx: CanvasRenderingContext2D,
  run: SurvivorRun,
  theme: ThemeDefinition,
  cam: Point,
  art: SurvivorArt,
) {
  const chapter = Math.floor((run.stage.index - 1) / 3);
  const artReady = Number(loaded(art.terrain)) + 2 * Number(loaded(art.props));
  let entry = tiles.get(run);
  if (!entry || entry.chapter !== chapter || entry.theme !== theme || entry.artReady !== artReady) {
    entry = { chapter, theme, artReady, images: new Map() };
    tiles.set(run, entry);
  }
  // The viewport often scales a tile to a fractional number of backing pixels.
  // Share the rounded edge with its neighbour so filtering cannot reveal the backdrop.
  const matrix = ctx.getTransform();
  ctx.save();
  ctx.resetTransform();
  for (let y = Math.floor(cam.y / TILE); y <= Math.floor((cam.y + VIEW.height) / TILE); y++)
    for (let x = Math.floor(cam.x / TILE); x <= Math.floor((cam.x + VIEW.width) / TILE); x++) {
      const key = `${x}:${y}`;
      let tile = entry.images.get(key);
      if (!tile) {
        tile = document.createElement('canvas');
        tile.width = tile.height = TILE;
        const paint = tile.getContext('2d')!;
        paint.fillStyle = theme.terminal.background;
        paint.fillRect(0, 0, TILE, TILE);
        paint.translate(-x * TILE, -y * TILE);
        paintScenery(
          paint,
          run,
          theme,
          { x: x * TILE, y: y * TILE },
          { width: TILE, height: TILE },
          art,
        );
        if (entry.images.size >= 12) entry.images.delete(entry.images.keys().next().value!);
      } else entry.images.delete(key);
      entry.images.set(key, tile);
      const left = Math.round(x * TILE * matrix.a + matrix.e);
      const top = Math.round(y * TILE * matrix.d + matrix.f);
      const right = Math.round((x + 1) * TILE * matrix.a + matrix.e);
      const bottom = Math.round((y + 1) * TILE * matrix.d + matrix.f);
      ctx.drawImage(tile, left, top, right - left, bottom - top);
    }
  ctx.restore();
}
