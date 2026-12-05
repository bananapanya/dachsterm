import type { SavedWorkspace } from './workspaceSnapshot';

export type SaverParts = {
  /** The last work as it is now; null when there is no tab to keep. */
  capture: () => Promise<SavedWorkspace | null>;
  /** Replaces the kept last work, or forgets it for null. */
  write: (data: SavedWorkspace | null) => Promise<void>;
  delayMs?: number;
};

/**
 * Keeps the last work current (AW.12). Changes within `delayMs` (two seconds) are gathered into one
 * write, and the same work is not written twice. Writes never overlap. While held, as when the
 * start has not settled what it restores, nothing is written: the work kept from before must not be
 * replaced by a window still filling. `finish` writes once more when the app closes normally, and
 * nothing after it; an app that ends without closing keeps the last write.
 */
export class LastWorkSaver {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private chain: Promise<void> = Promise.resolve();
  /** What was last written in this run; undefined until the first write. */
  private written: string | undefined;
  private dirty = false;
  private held = true;
  private ended = false;
  private readonly delayMs: number;

  constructor(private readonly parts: SaverParts) {
    this.delayMs = parts.delayMs ?? 2000;
  }

  /** Something the last work keeps may have changed. */
  changed() {
    if (this.ended) return;
    this.dirty = true;
    this.schedule();
  }

  /** Writes nothing until `release`. */
  hold() {
    this.held = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Writing may go on, starting with what changed while held. */
  release() {
    this.held = false;
    this.schedule();
  }

  get holding() {
    return this.held;
  }

  /** The last write of a normal close. A held saver writes nothing, keeping the work from before. */
  finish(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.ended) return this.chain;
    this.ended = true;
    if (this.held) return this.chain;
    return this.run(true);
  }

  private schedule() {
    if (this.held || this.ended || !this.dirty || this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run(false);
    }, this.delayMs);
  }

  private run(final: boolean): Promise<void> {
    this.chain = this.chain.then(async () => {
      if (this.held || (this.ended && !final)) return;
      this.dirty = false;
      try {
        const data = await this.parts.capture();
        const text = JSON.stringify(data);
        if (text === this.written) return;
        await this.parts.write(data);
        this.written = text;
      } catch {
        // Not kept this time; the next change writes again, and the work from before stays.
        this.dirty = true;
      }
    });
    return this.chain;
  }
}
