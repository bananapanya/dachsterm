import { drawSurvivor } from '../../../src/features/games/survivor/renderer';
import { loadSurvivorArt, loaded } from '../../../src/features/games/survivor/art';
import { drawScenery } from '../../../src/features/games/survivor/scenery';
import { VIEW } from '../../../src/features/games/survivor/content';
import { newSurvivor, stepSurvivor } from '../../../src/features/games/survivor/engine';
import { spawnEnemy } from '../../../src/features/games/survivor/enemies';
import { getTheme } from '../../../src/themes/registry';
import type { EnemyKind } from '../../../src/features/games/survivor/types';

const canvas = document.querySelector('canvas')!;
const atlas = loadSurvivorArt();
let ready = false;
void atlas.ready.then(async () => {
  await window.survivorQuality.draw(1);
  ready = [atlas.dog, atlas.enemies, atlas.terrain, atlas.props].every(loaded);
});
declare global {
  interface Window {
    survivorQuality: {
      ready: () => boolean;
      checkTileCoverage: () => boolean;
      drawSkills: () => { spark: boolean; quill: boolean };
      checkMovingTerrain: () => { returnsToScene: boolean; stableOnHit: boolean };
      draw: (
        stage: number,
        dark?: boolean,
        dense?: boolean,
        reduced?: boolean,
      ) => Promise<{
        immutable: boolean;
        pixels: string;
        p95: number;
        intervalP95: number;
        over20ms: number;
      }>;
    };
  }
}
window.survivorQuality = {
  ready: () => ready,
  drawSkills() {
    const run = newSurvivor(42);
    run.stage.index = 7;
    run.nextSpawnTick = Infinity;
    run.weapons = [
      { id: 'spark', rank: 5, evolved: true },
      { id: 'quill', rank: 5, evolved: true },
    ];
    run.weaponTimers.spark = 18;
    const positions: [EnemyKind, number, number][] = [
      ['golem', 160, -35],
      ['boar', 225, 64],
      ['slime', 346, 100],
      ['golem', 224, -166],
      ['mushroom', 42, -163],
      ['boar', -220, 142],
      ['armoredBoar', -350, -90],
    ];
    for (const [kind, x, y] of positions) {
      const e = spawnEnemy(run, kind)!;
      e.x = run.player.x + x;
      e.y = run.player.y + y;
    }
    for (let i = 0; i < 19; i++) stepSurvivor(run, 1 / 60);
    const paint = () => drawSurvivor(canvas, run, getTheme('github-dark'), atlas, false);
    paint();
    const both = canvas.toDataURL();
    const attacks = run.attacks;
    const visible = (kind: 'spark' | 'quill') => {
      run.attacks = attacks.filter((a) => a.kind !== kind);
      paint();
      return canvas.toDataURL() !== both;
    };
    const result = { spark: visible('spark'), quill: visible('quill') };
    run.attacks = attacks;
    paint();
    return result;
  },
  checkTileCoverage() {
    const surface = document.createElement('canvas');
    surface.width = 1217;
    surface.height = 685;
    const ctx = surface.getContext('2d')!;
    const run = newSurvivor(42),
      theme = getTheme(),
      cam = { x: 1201.75, y: 987.25 };
    const pixels = (backdrop: string) => {
      ctx.resetTransform();
      ctx.fillStyle = backdrop;
      ctx.fillRect(0, 0, surface.width, surface.height);
      const sx = surface.width / VIEW.width,
        sy = surface.height / VIEW.height;
      ctx.setTransform(sx, 0, 0, sy, -Math.round(cam.x * sx), -Math.round(cam.y * sy));
      drawScenery(ctx, run, theme, cam, atlas);
      return ctx.getImageData(0, 0, surface.width, surface.height).data;
    };
    const a = pixels(theme.terminal.white),
      b = pixels(theme.terminal.black);
    return a.every((v, i) => v === b[i]);
  },
  checkMovingTerrain() {
    const run = newSurvivor(42);
    const draw = () => drawSurvivor(canvas, run, getTheme(), atlas, false);
    // This strip contains only terrain, outside the player and hit readout.
    const terrain = () => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, 70).data;
    draw();
    const start = canvas.toDataURL();
    for (const x of [1610.25, 1968.5, 2830.75, 1600]) {
      run.player.x = x;
      draw();
    }
    const returnsToScene = canvas.toDataURL() === start;
    const before = terrain();
    run.tick = 5;
    run.lastDamage = { tick: 4, amount: 7 };
    draw();
    const after = terrain();
    return { returnsToScene, stableOnHit: before.every((value, i) => value === after[i]) };
  },
  async draw(stage, dark = false, dense = false, reduced = true) {
    const run = newSurvivor(42);
    run.stage.index = stage;
    run.tick = 150;
    const kinds: EnemyKind[] = [
      'slime',
      'bat',
      'mushroom',
      'golem',
      'boar',
      'giantSlime',
      'armoredBoar',
      'boss',
    ];
    for (let i = 0; i < (dense ? 180 : 8); i++) {
      const e = spawnEnemy(run, dense ? kinds[i % 5] : kinds[i]);
      if (!e) continue;
      e.x = 1600 - 380 + (i % (dense ? 18 : 4)) * (dense ? 44 : 240);
      e.y = 1600 - 150 + Math.floor(i / (dense ? 18 : 4)) * (dense ? 32 : 290);
    }
    const snapshot = JSON.stringify(run);
    const samples: number[] = [];
    const intervals: number[] = [];
    let previousFrame: number | undefined;
    for (let i = 0; i < (dense ? 120 : 1); i++) {
      if (dense) {
        const now = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
        if (previousFrame !== undefined) intervals.push(now - previousFrame);
        previousFrame = now;
      }
      // Only the fixture advances animation time; rendering must leave all state intact.
      if (!reduced) run.tick = 150 + i;
      const before = performance.now();
      drawSurvivor(canvas, run, getTheme(dark ? 'github-dark' : undefined), atlas, reduced);
      samples.push(performance.now() - before);
    }
    run.tick = 150;
    samples.sort((a, b) => a - b);
    intervals.sort((a, b) => a - b);
    return {
      immutable: snapshot === JSON.stringify(run),
      pixels: canvas.toDataURL(),
      p95: samples[Math.floor(samples.length * 0.95)],
      intervalP95: intervals[Math.floor(intervals.length * 0.95)] ?? 0,
      over20ms: intervals.filter((ms) => ms > 20).length,
    };
  },
};
window.survivorQuality.draw(1);
