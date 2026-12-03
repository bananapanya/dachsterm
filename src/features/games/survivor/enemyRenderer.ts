import type { ThemeDefinition } from '../../../themes/contract';
import { canvasFont } from './canvasFont';
import { drawCell, loaded } from './art';
import { isElite } from './content';
import type { EnemyKind, SurvivorEnemy, SurvivorRun } from './types';

const cells: Record<EnemyKind, number> = {
  slime: 0,
  bat: 1,
  mushroom: 2,
  golem: 3,
  boar: 4,
  giantSlime: 5,
  armoredBoar: 6,
  boss: 7,
};

export function drawSurvivorEnemy(
  ctx: CanvasRenderingContext2D,
  e: SurvivorEnemy,
  run: SurvivorRun,
  theme: ThemeDefinition,
  reduced: boolean,
  sheet: HTMLImageElement,
) {
  const t = theme.terminal,
    r = e.radius;
  const elite = isElite(e.kind) || e.kind === 'boss';
  const windup = e.behavior?.mode === 'windup';
  const charging = e.behavior?.mode === 'charge';
  const beat = reduced ? 0 : Math.sin(run.tick * (e.kind === 'bat' ? 0.27 : 0.14) + e.id);
  const size = r * (e.kind === 'bat' ? 3.45 : 2.65);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.fillStyle = t.black;
  ctx.globalAlpha = 0.24;
  ctx.beginPath();
  ctx.ellipse(0, r * 0.67, r, r * 0.29, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.save();
  const facing = windup || charging ? e.behavior!.direction.x : run.player.x - e.x;
  ctx.translate(0, e.kind === 'bat' ? -4 + beat * 3 : -Math.max(0, beat) * 2);
  ctx.scale(facing < 0 ? -1 : 1, windup ? 0.9 : 1 + beat * (e.kind === 'slime' ? 0.05 : 0.016));
  if (charging) ctx.rotate(0.08);
  if (loaded(sheet)) drawCell(ctx, sheet, 4, cells[e.kind], -size / 2, -size * 0.57, size);
  else {
    ctx.fillStyle = t.magenta;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
  if (e.lastHitTick !== undefined && run.tick - e.lastHitTick < 6) {
    ctx.strokeStyle = t.brightYellow;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5 + e.id;
      ctx.moveTo(Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.8);
      ctx.lineTo(Math.cos(a) * r * 1.25, Math.sin(a) * r * 1.25);
    }
    ctx.stroke();
  }
  if (windup) {
    ctx.font = canvasFont(theme, 'large', true);
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = t.background;
    ctx.fillStyle = t.red;
    ctx.strokeText('!', 0, -size * 0.58);
    ctx.fillText('!', 0, -size * 0.58);
  }
  if (e.hp < e.maxHp || elite) {
    ctx.fillStyle = t.black;
    ctx.fillRect(-r, r + 6, 2 * r, 5);
    ctx.fillStyle = elite ? t.brightYellow : t.brightRed;
    ctx.fillRect(-r + 1, r + 7, ((2 * r - 2) * e.hp) / e.maxHp, 3);
  }
  ctx.restore();
}
