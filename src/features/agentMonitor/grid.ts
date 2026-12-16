import { gradient, paint, type MonitorPalette, type Rgb } from '../../themes/adapters/agentMonitor';
import { DotLayer } from './dotLayer';
import { cellLength, cellWidth } from './format';

const FONT_PX = 13;

/**
 * A canvas drawn as a fixed-width cell grid, the way a terminal program draws. Positions in cells
 * unless a name says pixels.
 */
export class Grid {
  cw = 8;
  ch = 17;
  cols = 80;
  rows = 24;
  width = 0;
  height = 0;
  palette!: MonitorPalette;
  /** Device pixels per CSS pixel. */
  private ratio = 1;
  private font = '';
  /** Drawn widths of narrow characters in the current font. */
  private widths = new Map<string, number>();
  /** Each zone's dots, and the one being drawn with its top left in device pixels. */
  private layers = new Map<string, DotLayer>();
  private open: { layer: DotLayer; x: number; y: number } | null = null;

  constructor(
    readonly g: CanvasRenderingContext2D,
    private readonly family: string,
  ) {}

  resize(width: number, height: number, ratio: number) {
    const canvas = this.g.canvas;
    this.width = width;
    this.height = height;
    this.ratio = ratio;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    this.g.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.font = this.fontOf(FONT_PX);
    this.g.font = this.font;
    this.widths.clear();
    this.cw = this.g.measureText('M').width || 8;
    this.ch = Math.round(FONT_PX * 1.32);
    this.cols = Math.floor(width / this.cw);
    this.rows = Math.floor(height / this.ch);
  }

  /**
   * Resizes when the size differs. A frame can run after the page changes size but before the
   * resize observer does, and would otherwise be drawn at the old size. Says whether it did, as a
   * resized canvas is empty.
   */
  fit(width: number, height: number, ratio: number) {
    if (width === this.width && height === this.height && ratio === this.ratio) return false;
    this.resize(width, height, ratio);
    return true;
  }

  /** The grid's font family at `px` pixels, for glyphs drawn smaller than a cell. */
  fontOf(px: number) {
    return `${px}px ${this.family}`;
  }

  /**
   * Empties the canvas. The pane behind it paints the background, see-through when the window's
   * transparency is set, so the canvas itself never paints the background color.
   */
  clear() {
    this.g.clearRect(0, 0, this.width, this.height);
    this.prepare();
  }

  /** Sets what every text relies on: needed before drawing a frame that clears only some zones. */
  prepare() {
    const g = this.g;
    g.font = this.font;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
  }

  /**
   * Writes `text` at a cell and returns the cell after it. Narrow characters go one per cell, and a
   * symbol the font draws wider than a cell (⇧, ⇄, ⎇) is narrowed into it; runs of wide ones are
   * drawn together, so Hangul keeps its own spacing.
   */
  text(x: number, y: number, text: string, color: string, max?: number) {
    const limit = max === undefined ? Infinity : x + max;
    return this.write(x, y * this.ch + this.ch / 2 + 1, text, color, limit);
  }

  /** As `text`, at a pixel position. */
  textAt(px: number, py: number, text: string, color: string) {
    this.write(px / this.cw, py, text, color, Infinity);
  }

  private write(x: number, py: number, text: string, color: string, limit: number) {
    const g = this.g;
    g.fillStyle = color;
    let cx = x;
    let run = '';
    let runX = 0;
    const left = (cell: number) => cell * this.cw;
    // Wide glyphs are rarely exactly two cells wide: each run is stretched to its cells, as a
    // terminal does, so the text after it keeps the grid without a gap.
    const flush = () => {
      if (!run) return;
      const target = (cx - runX) * this.cw;
      const measured = g.measureText(run).width;
      if (measured > 0 && Math.abs(measured - target) > 0.5) {
        g.save();
        g.translate(left(runX), 0);
        g.scale(target / measured, 1);
        g.fillText(run, 0, py);
        g.restore();
      } else g.fillText(run, left(runX), py);
      run = '';
    };
    for (const ch of text) {
      const w = cellWidth(ch);
      if (cx + w > limit) break;
      if (w === 2) {
        if (!run) runX = cx;
        run += ch;
      } else {
        flush();
        if (ch !== ' ') this.narrow(ch, left(cx), py);
      }
      cx += w;
    }
    flush();
    return cx;
  }

  private narrow(ch: string, px: number, py: number) {
    const g = this.g;
    let width = this.widths.get(ch);
    if (width === undefined) {
      width = g.measureText(ch).width;
      this.widths.set(ch, width);
    }
    if (width <= this.cw + 0.5) return g.fillText(ch, px, py);
    g.save();
    g.translate(px, 0);
    g.scale(this.cw / width, 1);
    g.fillText(ch, 0, py);
    g.restore();
  }

  /** A rounded single-line box with a title in its top edge and an optional note at the right. */
  box(
    x: number,
    y: number,
    w: number,
    h: number,
    title: string,
    mark: string,
    right = '',
    rightColor = this.palette.dim,
  ) {
    const { g, cw, ch, palette: p } = this;
    const r = 5;
    const x0 = Math.round(x * cw + cw / 2) + 0.5;
    const y0 = Math.round(y * ch + ch / 2) + 0.5;
    const x1 = Math.round((x + w - 1) * cw + cw / 2) + 0.5;
    const y1 = Math.round((y + h - 1) * ch + ch / 2) + 0.5;
    g.strokeStyle = p.line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x0 + r, y0);
    g.lineTo(x1 - r, y0);
    g.arcTo(x1, y0, x1, y0 + r, r);
    g.lineTo(x1, y1 - r);
    g.arcTo(x1, y1, x1 - r, y1, r);
    g.lineTo(x0 + r, y1);
    g.arcTo(x0, y1, x0, y1 - r, r);
    g.lineTo(x0, y0 + r);
    g.arcTo(x0, y0, x0 + r, y0, r);
    g.stroke();
    // A box narrower than its title cuts the title.
    const tw = Math.min(cellLength(title) + cellLength(mark), Math.max(0, w - 6));
    g.clearRect((x + 2) * cw, y * ch + 2, (tw + 2) * cw, ch - 4);
    const tx = this.text(x + 3, y, mark, p.warning, tw);
    this.text(tx, y, title, p.title, x + 3 + tw - tx);
    if (right && cellLength(right) + tw + 8 < w) {
      const rw = cellLength(right);
      g.clearRect((x + w - rw - 4) * cw, y * ch + 2, (rw + 2) * cw, ch - 4);
      this.text(x + w - rw - 3, y, right, rightColor);
    }
  }

  /** A bar of half-cell blocks, `value` from 0 to 1, colored along `stops`. */
  gauge(x: number, y: number, cells: number, value: number, stops: readonly Rgb[]) {
    const { g, cw, ch, palette: p } = this;
    const n = cells * 2;
    for (let i = 0; i < n; i++) {
      const on = i < value * n;
      g.fillStyle = on
        ? paint(
            value > 0.8 && i > n * 0.75 ? p.warningRgb : gradient(stops, 0.3 + (i / n) * 0.65),
            1,
          )
        : p.faint;
      g.fillRect(x * cw + (i * cw) / 2 + 1, y * ch + ch * 0.3, cw / 2 - 2, ch * 0.42);
    }
  }

  /** A sprite of quarter-cell pixels, `#` filled. */
  /**
   * Pixel art in half cells (`w` and `h` scale them), one color per letter and `.` left clear.
   * Runs of a color are one rectangle and every edge falls on a device pixel, so no seam of the
   * background shows between pixels.
   */
  pixels(
    map: readonly string[],
    px: number,
    py: number,
    colors: Readonly<Record<string, string>>,
    w = 1,
    h = 1,
  ) {
    const { g, ratio } = this;
    const sx = (this.cw / 2) * w;
    const sy = (this.ch / 2) * h;
    const snap = (v: number) => Math.round(v * ratio) / ratio;
    map.forEach((row, r) => {
      const y0 = snap(py + r * sy);
      const y1 = snap(py + (r + 1) * sy);
      for (let c = 0; c < row.length;) {
        const ch = row[c];
        let end = c + 1;
        while (end < row.length && row[end] === ch) end++;
        const color = colors[ch];
        if (ch !== '.' && color) {
          const x0 = snap(px + c * sx);
          g.fillStyle = color;
          g.fillRect(x0, y0, snap(px + end * sx) - x0, y1 - y0);
        }
        c = end;
      }
    });
  }

  /** Fills whole cells, for a selected row. */
  band(x: number, y: number, w: number, h: number, color: string) {
    this.g.fillStyle = color;
    this.g.fillRect(x * this.cw, y * this.ch, w * this.cw, h * this.ch);
  }

  /** Clears whole cells back to the pane's background, for a line drawn over what was there. */
  erase(x: number, y: number, w: number, h: number) {
    this.g.clearRect(x * this.cw, y * this.ch, w * this.cw, h * this.ch);
  }

  /** A zone's whole cells as device pixels. */
  private bounds(x: number, y: number, w: number, h: number) {
    const at = (v: number) => Math.round(v * this.ratio);
    const x0 = at(x * this.cw);
    const y0 = at(y * this.ch);
    return { x0, y0, w: at((x + w) * this.cw) - x0, h: at((y + h) * this.ch) - y0 };
  }

  /**
   * Empties a zone to draw it again while the others keep what they show. Its edges fall on
   * device pixels, so nothing of the last frame is left along them.
   */
  clearZone(x: number, y: number, w: number, h: number) {
    const b = this.bounds(x, y, w, h);
    const r = this.ratio;
    this.g.clearRect(b.x0 / r, b.y0 / r, b.w / r, b.h / r);
  }

  /** The pixels of art `scale` times as large, as whole device pixels across: no uneven columns. */
  crispScale(scale: number, least: number) {
    const full = (this.cw / 2) * this.ratio;
    if (scale >= 1) return 1;
    return Math.max(Math.ceil(full * least), Math.floor(full * scale)) / full;
  }

  /** Runs `draw`, whose dots in these cells are gathered and then put under its text. */
  withDots(name: string, [x, y, w, h]: readonly number[], draw: () => void) {
    const b = this.bounds(x, y, w, h);
    let layer = this.layers.get(name);
    if (!layer) this.layers.set(name, (layer = new DotLayer()));
    layer.begin(Math.max(0, b.w), Math.max(0, b.h));
    this.open = { layer, x: b.x0, y: b.y0 };
    draw();
    this.open = null;
    layer.flush(this.g, b.x0, b.y0);
  }

  /** A round dot at a pixel position, in the open dot layer. */
  dot(px: number, py: number, radius: number, color: Rgb, opacity: number) {
    const { open, ratio: r } = this;
    open?.layer.dot(px * r - open.x, py * r - open.y, radius * r, color, opacity);
  }

  /** Takes a round piece out of the open layer's dots. */
  cutDot(px: number, py: number, radius: number) {
    const { open, ratio: r } = this;
    open?.layer.cut(px * r - open.x, py * r - open.y, radius * r);
  }
}
