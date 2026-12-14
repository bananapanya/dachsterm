import type { IMarker, Terminal } from '@xterm/xterm';
import { logicalLines, logicalStart, type LogicalLine } from './highlightBuffer';
import type { Match } from './highlightMatch';
import type { HighlightRule } from './highlightRules';

/** Skip whole lines that won't fit. A truncated suffix could match a start-of-line rule. */
const maxRows = 1000;
const floor = (cursor: number) => Math.max(0, cursor - maxRows + 1);

type HighlightBatch = {
  lines: LogicalLine[];
  anchor: IMarker;
};

/** Tracks the unfinished logical line across writes and scrollback trimming. */
export class HighlightScan {
  private resume: IMarker;
  /** Text already on the screen, including lines below a cursor moved up by the shell. */
  private prior = new Map<number, string>();
  private fired = new Set<string>();

  /** Called at the exact end of replay, or when the user starts watching existing output. */
  constructor(private readonly terminal: Terminal) {
    const buffer = terminal.buffer.active;
    const cursor = buffer.baseY + buffer.cursorY;
    const row = logicalStart(buffer, cursor, floor(cursor));
    this.resume = terminal.registerMarker(row - cursor);
    let last = buffer.length - 1;
    while (last > cursor && !buffer.getLine(last)?.translateToString(true)) last--;
    for (const line of logicalLines(buffer, row, last)) {
      if (line.text) this.prior.set(line.row, line.text);
    }
  }

  dispose() {
    this.resume.dispose();
  }

  /** Replay colors have their own match budget and never consume the live cursor line. */
  read(history: boolean): HighlightBatch | null {
    const buffer = this.terminal.buffer.active;
    const cursor = buffer.baseY + buffer.cursorY;
    const resumed = this.resume.line;
    const last = history ? resumed - 1 : cursor;
    // Moving up and then down must not turn previously scanned text into a new prompt.
    if (!history && cursor < resumed) return null;
    // Erasing the screen disposes its markers but keeps scrollback. Its old prompts are not new.
    const from = this.resume.isDisposed ? buffer.baseY : resumed;
    let first = history ? floor(last) : Math.max(floor(last), from);
    while (first <= last && buffer.getLine(first)?.isWrapped) first++;
    if (first > last) return null;
    const lines = logicalLines(buffer, first, last);
    if (!lines.length) return null;
    if (!history) {
      if (first !== resumed) {
        this.fired.clear();
        this.prior.clear();
      }
      this.resume.dispose();
      this.resume = this.terminal.registerMarker(first + lines[lines.length - 1].row - cursor);
    }
    return { lines, anchor: this.terminal.registerMarker(first - cursor) };
  }

  /** Deduplicate only rules with side effects. Color-only matches never need string keys. */
  fresh(rules: HighlightRule[], batch: HighlightBatch, matches: Match[]) {
    const { lines } = batch;
    const fired = new Set<string>();
    const fresh = matches.filter(({ line, rule, start, end }) => {
      const item = rules[rule];
      if (!item.notify && !item.send) return false;
      const { text, row } = lines[line];
      const priorText = this.prior.get(row);
      const last = line === lines.length - 1;
      if (last || line === 0) {
        const key = `${item.id}:${start}:${text.slice(start, end)}`;
        if (last) fired.add(key);
        if (line === 0 && this.fired.has(key)) return false;
      }
      return (
        !priorText ||
        end > priorText.length ||
        text.slice(start, end) !== priorText.slice(start, end)
      );
    });
    this.fired = fired;
    const advanced = lines[lines.length - 1].row;
    if (this.prior.size && advanced) {
      const remaining = new Map<number, string>();
      for (const [row, text] of this.prior)
        if (row >= advanced) remaining.set(row - advanced, text);
      this.prior = remaining;
    }
    return fresh;
  }
}
