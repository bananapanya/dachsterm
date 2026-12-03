import { DASH, WEAPON_RULES } from './content';
import type { ThemeDefinition } from '../../../themes/contract';
import type { SurvivorAttack, SurvivorPlayer, SurvivorRun } from './types';

type Ink = ThemeDefinition['terminal'];
const turn = Math.PI * 2;
function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, ink: string) {
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, turn);
  ctx.fill();
}
function ring(ctx: CanvasRenderingContext2D, r: number, ink: string, width: number) {
  ctx.strokeStyle = ink;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, turn);
  ctx.stroke();
}

export function drawWeaponEffect(
  ctx: CanvasRenderingContext2D,
  a: SurvivorAttack,
  tick: number,
  t: Ink,
  reduced: boolean,
) {
  ctx.save();
  ctx.translate(a.x, a.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (a.kind) {
    case 'spark': {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      for (let i = 1; i < a.nodes.length; i++) {
        const from = a.nodes[i - 1],
          to = a.nodes[i],
          dx = to.x - from.x,
          dy = to.y - from.y;
        const length = Math.hypot(dx, dy) || 1;
        for (let j = 1; j < 6; j++) {
          const variation = Math.sin(a.id + i * 7 + j * 2 + (reduced ? 0 : Math.floor(tick / 4)));
          const offset = (j % 2 ? 1 : -1) * (0.72 + variation * 0.28) * Math.min(13, length / 6);
          ctx.lineTo(
            from.x - a.x + (dx * j) / 6 - (dy / length) * offset,
            from.y - a.y + (dy * j) / 6 + (dx / length) * offset,
          );
        }
        ctx.lineTo(to.x - a.x, to.y - a.y);
      }
      const fade = Math.min(1, (a.endTick - tick) / 5);
      ctx.globalAlpha = fade * 0.24;
      ctx.lineWidth = 13;
      ctx.strokeStyle = t.brightCyan;
      ctx.stroke();
      ctx.globalAlpha = fade;
      ctx.lineWidth = 6;
      ctx.strokeStyle = t.blue;
      ctx.stroke();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = t.brightYellow;
      ctx.stroke();
      for (const hit of a.nodes.slice(1)) disc(ctx, hit.x - a.x, hit.y - a.y, 4, t.white);
      break;
    }
    case 'quill': {
      ctx.rotate(Math.atan2(a.direction.y, a.direction.x));
      if (!reduced) {
        ctx.fillStyle = t.brightMagenta;
        ctx.globalAlpha = 0.25;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-38, -2);
        ctx.lineTo(-50, 1);
        ctx.lineTo(-14, 4);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = t.magenta;
      ctx.beginPath();
      ctx.moveTo(11, 0);
      ctx.quadraticCurveTo(-5, -12, -22, -6);
      ctx.lineTo(-16, -1);
      ctx.lineTo(-23, 4);
      ctx.quadraticCurveTo(-10, 8, 11, 0);
      ctx.fill();
      ctx.strokeStyle = t.black;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = t.brightYellow;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-19, 0);
      ctx.lineTo(11, 0);
      ctx.moveTo(-9, -1);
      ctx.lineTo(-15, -5);
      ctx.moveTo(-4, 0);
      ctx.lineTo(-11, 4);
      ctx.stroke();
      break;
    }
    case 'trail':
      ctx.globalAlpha = 0.12;
      disc(ctx, 0, 0, a.radius, t.blue);
      ctx.globalAlpha = 0.65;
      ctx.rotate(a.id % 2 ? -0.35 : 0.35);
      disc(ctx, 0, 3, 8, t.cyan);
      for (let i = 0; i < 4; i++) {
        const angle = Math.PI + ((i + 0.5) * Math.PI) / 4;
        disc(ctx, Math.cos(angle) * 13, Math.sin(angle) * 13, 3.4, t.cyan);
      }
      break;
    case 'wave':
      if (a.waiting) break;
      ctx.globalAlpha = 0.28;
      ring(ctx, Math.max(0, a.radius - 5), t.cyan, 9);
      ctx.globalAlpha = 0.95;
      ring(ctx, a.radius, t.brightCyan, 2.5);
      ctx.setLineDash([12, 9]);
      ring(ctx, a.radius * 0.84, t.blue, 2);
      break;
    case 'acorn': {
      ctx.setLineDash(a.exploded ? [] : [5, 6]);
      ring(ctx, a.radius, t.yellow, 2.5);
      if (a.exploded) {
        ctx.globalAlpha = 0.3;
        disc(ctx, 0, 0, a.radius, t.brightYellow);
        break;
      }
      const remaining = Math.max(0, a.impactTick - tick) / WEAPON_RULES.acornDelay;
      ctx.translate(0, reduced ? 0 : -remaining * 78);
      disc(ctx, 0, 0, 8, t.yellow);
      ctx.fillStyle = t.brightBlack;
      ctx.fillRect(-9, -7, 18, 5);
      ctx.fillRect(0, -12, 3, 6);
      break;
    }
    case 'orbit':
      ring(ctx, a.radius + 2, t.cyan, 2);
      disc(ctx, 0, 0, a.radius, t.blue);
      ctx.rotate(-0.5);
      ctx.strokeStyle = t.brightYellow;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 1, a.radius * 1.3, a.radius * 0.4, 0, 0, turn);
      ctx.stroke();
      disc(ctx, -3, -4, 3, t.brightCyan);
      break;
    case 'boomerang':
      if (a.leg === 'waiting') break;
      ctx.rotate(reduced ? 0 : tick * 0.22);
      ctx.strokeStyle = t.yellow;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-10, 0);
      ctx.lineTo(10, 0);
      ctx.stroke();
      for (const side of [-1, 1]) {
        disc(ctx, side * 10, -3, 4.5, t.brightYellow);
        disc(ctx, side * 10, 3, 4.5, t.brightYellow);
      }
      break;
  }
  ctx.restore();
}

export function drawDefeatEffects(
  ctx: CanvasRenderingContext2D,
  run: SurvivorRun,
  t: Ink,
  reduced: boolean,
) {
  ctx.save();
  for (const e of run.defeats) {
    const age = (run.tick - e.tick) / 16;
    ctx.globalAlpha = (1 - age) * 0.8;
    const radius = e.radius * (reduced ? 0.8 : 0.65 + age);
    for (let i = 0; i < 5; i++) {
      const a = e.id + (i * turn) / 5;
      disc(
        ctx,
        e.x + Math.cos(a) * radius,
        e.y + Math.sin(a) * radius,
        3.5 * (1 - age) + 0.6,
        t.brightYellow,
      );
    }
  }
  ctx.restore();
}

export function drawDodge(
  ctx: CanvasRenderingContext2D,
  p: SurvivorPlayer,
  tick: number,
  t: Ink,
  reduced: boolean,
) {
  if (tick >= p.dash.untilTick) return;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(Math.atan2(p.dash.direction.y, p.dash.direction.x));
  if (!reduced) {
    const length = 22 + 48 * (1 - (p.dash.untilTick - tick) / DASH.ticks);
    ctx.strokeStyle = t.brightCyan;
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      ctx.globalAlpha = i ? 0.5 : 0.9;
      ctx.lineWidth = i ? 3 : 5;
      ctx.beginPath();
      ctx.moveTo(-18, i * 9);
      ctx.lineTo(-length, i * 10);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 0.85;
  ring(ctx, p.radius + 5, t.cyan, 2);
  ctx.restore();
}
