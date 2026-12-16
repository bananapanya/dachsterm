import { formatCount } from './format';
import type { Grid } from './grid';

/** How long a digit takes to roll over, in seconds. */
const ROLL = 0.14;

/** A count that climbs toward its value and rolls each digit that changes, as a meter does. */
export class Odometer {
  shown = 0;
  text = '';
  private before = '';
  private changedAt = -1;

  /**
   * Moves the count `dt` seconds toward `value`. Without time (paused or reduced motion) it shows
   * the value at once.
   */
  step(value: number, dt: number, t: number) {
    if (dt <= 0 || this.text === '' || value < this.shown) this.shown = value;
    else {
      this.shown += (value - this.shown) * Math.min(1, dt * 2.5);
      if (value - this.shown < 1) this.shown = value;
    }
    const text = formatCount(this.shown);
    if (text !== this.text) {
      this.before = dt > 0 ? this.text : text;
      this.text = text;
      this.changedAt = t;
    }
  }

  /** How far each character, counted from the right, has rolled: 1 when it is still. */
  progress(t: number) {
    return Math.min(1, (t - this.changedAt) / ROLL);
  }

  /** Still climbing or rolling at `t`, with `value` the count to reach. */
  moving(value: number, t: number) {
    return this.shown !== value || this.progress(t) < 1;
  }

  /** The character `i` places from the right before the latest change. */
  previous(i: number) {
    return this.before[this.before.length - 1 - i] ?? '';
  }

  /** Writes the count at a cell and returns the cell after it. */
  draw(grid: Grid, x: number, y: number, color: string, t: number) {
    const { g, cw, ch } = grid;
    const roll = this.progress(t);
    const text = this.text;
    for (let i = 0; i < text.length; i++) {
      const now = text[text.length - 1 - i];
      const was = this.previous(i);
      const cx = x + text.length - 1 - i;
      if (roll >= 1 || was === now || !/\d/.test(now + was)) {
        grid.text(cx, y, now, color);
        continue;
      }
      g.save();
      g.beginPath();
      g.rect(cx * cw, y * ch, cw, ch);
      g.clip();
      const top = y * ch + ch / 2 + 1;
      grid.textAt(cx * cw, top - roll * ch, was, color);
      grid.textAt(cx * cw, top + (1 - roll) * ch, now, color);
      g.restore();
    }
    return x + text.length;
  }
}
