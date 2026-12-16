import type { Rgb } from '../../themes/adapters/agentMonitor';

/** Steps a dot's center is rounded to inside a pixel: finer than the eye tells at these sizes. */
const PHASES = 8;

/** How much of each pixel around a dot's center it covers, 0 to 255, row by row. */
type Mask = { reach: number; cover: Uint8Array };

/**
 * A zone's dots, painted into memory and put on the canvas in one go. The monitor draws thousands
 * of small round dots a frame; as canvas paths each one costs the browser an outline to fill, and
 * together they were most of what the monitor used. Positions are in device pixels from the
 * zone's top left; a dot over another blends as it would on the canvas.
 */
export class DotLayer {
  width = 0;
  height = 0;
  pixels = new Uint8ClampedArray(0);
  private words = new Uint32Array(0);
  private masks = new Map<number, Mask[]>();
  private image: ImageData | null = null;
  private canvas: HTMLCanvasElement | null = null;

  /** Empties the layer, for a zone of this many device pixels. */
  begin(width: number, height: number) {
    if (width === this.width && height === this.height) {
      this.words.fill(0);
      return;
    }
    this.width = width;
    this.height = height;
    this.pixels = new Uint8ClampedArray(width * height * 4);
    this.words = new Uint32Array(this.pixels.buffer);
    this.image = null;
    this.masks.clear();
  }

  private mask(radius: number, px: number, py: number): Mask {
    let all = this.masks.get(radius);
    if (!all) this.masks.set(radius, (all = []));
    const at = py * PHASES + px;
    return (all[at] ??= maskOf(radius, (px + 0.5) / PHASES, (py + 0.5) / PHASES));
  }

  /** A dot of color `c` at opacity `a`. */
  dot(x: number, y: number, radius: number, c: Rgb, a: number) {
    const opacity = Math.max(0, Math.min(1, a));
    if (opacity === 0) return;
    this.each(x, y, radius, (at, cover) => {
      const d = this.pixels;
      const alpha = (cover * opacity) / 255;
      const under = (d[at + 3] / 255) * (1 - alpha);
      const sum = alpha + under;
      for (let k = 0; k < 3; k++) d[at + k] = ((c[k] | 0) * alpha + d[at + k] * under) / sum;
      d[at + 3] = sum * 255;
    });
  }

  /** Cuts a round hole, so the pane's background shows through. */
  cut(x: number, y: number, radius: number) {
    this.each(x, y, radius, (at, cover) => {
      this.pixels[at + 3] *= 1 - cover / 255;
    });
  }

  private each(x: number, y: number, radius: number, paint: (at: number, cover: number) => void) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const { reach, cover } = this.mask(
      radius,
      Math.floor((x - ix) * PHASES),
      Math.floor((y - iy) * PHASES),
    );
    const side = reach * 2 + 1;
    for (let r = 0; r < side; r++) {
      const py = iy - reach + r;
      if (py < 0 || py >= this.height) continue;
      for (let c = 0; c < side; c++) {
        const px = ix - reach + c;
        const covered = cover[r * side + c];
        if (covered && px >= 0 && px < this.width) paint((py * this.width + px) * 4, covered);
      }
    }
  }

  /** Puts the dots on `g` with their top left at device pixel (x, y), under what is there. */
  flush(g: CanvasRenderingContext2D, x: number, y: number) {
    if (!this.width || !this.height) return;
    this.canvas ??= document.createElement('canvas');
    const context = this.canvas.getContext('2d');
    if (!context) return;
    if (!this.image) {
      this.canvas.width = this.width;
      this.canvas.height = this.height;
      this.image = new ImageData(this.pixels, this.width, this.height);
    }
    context.putImageData(this.image, 0, 0);
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-over';
    g.drawImage(this.canvas, x, y);
    g.restore();
  }
}

/** A circle around (fx, fy) in the middle pixel; its edge fades over one pixel. */
function maskOf(radius: number, fx: number, fy: number): Mask {
  const reach = Math.ceil(radius + 0.5);
  const side = reach * 2 + 1;
  const cover = new Uint8Array(side * side);
  for (let r = 0; r < side; r++)
    for (let c = 0; c < side; c++) {
      const distance = Math.hypot(c - reach + 0.5 - fx, r - reach + 0.5 - fy);
      cover[r * side + c] = Math.round(Math.max(0, Math.min(1, radius + 0.5 - distance)) * 255);
    }
  return { reach, cover };
}
