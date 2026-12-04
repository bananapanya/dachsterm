import { paint, toRgb } from '../../themes/adapters/agentMonitor';
import type { Grid } from './grid';
import { hash } from './rain';

/** What the sky over the characters shows. */
export type Weather = 'clear' | 'cloudy' | 'rain' | 'storm';

/**
 * The weather follows the five-hour limit: clouds from half of it, rain from 80% and a storm from
 * 95% or while the account is rate limited. Unknown usage is a clear sky.
 */
export function weatherOf(percent: number | null, rateLimited: boolean): Weather {
  if (rateLimited || (percent !== null && percent >= 95)) return 'storm';
  if (percent === null || percent < 50) return 'clear';
  return percent < 80 ? 'cloudy' : 'rain';
}

/** Night from seven in the evening to six in the morning, by the local clock. */
export const isNight = (nowMs: number) => {
  const hour = new Date(nowMs).getHours();
  return hour < 6 || hour >= 19;
};

const MOON = ['.yyy.', 'yy...', 'y....', 'yy...', '.yyy.'];
const SUN = ['.yyy.', 'yyyyy', 'yyyyy', 'yyyyy', '.yyy.'];
const CLOUD = ['...kkkk.....', '.kkkkkkkkk..', 'kkkkkkkkkkkk'];

/**
 * The sky behind the characters, in pixels between `top` and `ground`: stars and the moon at night
 * or the sun by day, then clouds, rain and lightning by the weather.
 */
export function drawSky(
  grid: Grid,
  area: { left: number; right: number; top: number; ground: number },
  weather: Weather,
  nowMs: number,
  t: number,
) {
  const { g, cw, ch, palette: p } = grid;
  const { left, right, top, ground } = area;
  const width = right - left;
  const fg = p.foreground;
  const night = isNight(nowMs);
  const covered = weather !== 'clear';
  if (night && weather !== 'storm') {
    const stars = Math.floor(width / (cw * 5));
    for (let i = 0; i < stars; i++) {
      const sx = left + hash(i, 1, 5) * width;
      const sy = top + hash(i, 2, 5) * (ground - top) * 0.45;
      const twinkle = 0.5 + 0.5 * Math.sin(t * (0.8 + hash(i, 3, 5) * 2) + i);
      g.fillStyle = paint(fg, (covered ? 0.1 : 0.15) + 0.4 * twinkle);
      const size = hash(i, 4, 5) > 0.85 ? 2 : 1;
      g.fillRect(Math.round(sx), Math.round(sy), size, size);
    }
  }
  if (weather !== 'storm') {
    const body = night ? MOON : SUN;
    // Half-cell pixels are twice as tall as wide: halve the height to keep the disc round.
    grid.pixels(body, right - 8 * cw, top + ch * 0.1, { y: p.yellow }, 1, 0.5);
    if (!night && !covered && Math.floor(t * 2) % 2) {
      // The sun's rays blink.
      const cx = right - 8 * cw + (5 * cw) / 4;
      const cy = top + ch * 0.1 + (5 * ch) / 8;
      g.fillStyle = p.yellow;
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ])
        g.fillRect(cx + dx * cw * 1.1 - 1, cy + dy * ch * 0.55 - 1, 2, 2);
    }
  }
  if (covered) {
    const count = weather === 'cloudy' ? 2 : 4;
    const cloudWidth = CLOUD[0].length * (cw / 2);
    const tint = paint(fg, weather === 'cloudy' ? 0.12 : 0.18);
    for (let i = 0; i < count; i++) {
      const span = width + cloudWidth;
      const run = hash(i, 7, 9) * span - t * (6 + 4 * hash(i, 8, 9));
      const cx = left - cloudWidth + (((run % span) + span) % span);
      const cy = top + (i % 2) * ch * 0.45;
      grid.pixels(CLOUD, cx, cy, { k: tint });
    }
  }
  if (weather === 'rain' || weather === 'storm') {
    const drops = Math.floor(width / (cw * (weather === 'storm' ? 1.2 : 2.2)));
    const fall = ground - top;
    g.strokeStyle = paint(toRgb(p.cyan), 0.45);
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i < drops; i++) {
      const speed = 160 + 80 * hash(i, 11, 3);
      const dy = (t * speed + hash(i, 12, 3) * fall) % fall;
      const dx = left + ((hash(i, 13, 3) * width - dy * 0.25 + width) % width);
      g.moveTo(dx, top + dy);
      g.lineTo(dx - 2, top + dy + 6);
    }
    g.stroke();
  }
  if (weather === 'storm') {
    const beat = t % 4.5;
    if (beat < 0.12 || (beat > 0.2 && beat < 0.27)) {
      g.fillStyle = paint(fg, 0.08);
      g.fillRect(left, top, width, ground - top);
    }
  }
}
