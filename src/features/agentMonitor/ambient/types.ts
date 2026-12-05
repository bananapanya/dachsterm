import type { Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';

/** What just happened in a session, for its scene to answer. */
export type Pulse =
  | { kind: 'tool'; tool: Kind }
  | { kind: 'error' }
  | { kind: 'prompt' }
  | { kind: 'turnEnd' }
  | { kind: 'compact' };

/** How the session is doing between pulses. */
export type Mood = {
  working: boolean;
  /** Output tokens a second, smoothed. */
  outRate: number;
};

/** The colors a scene draws with: the session's own and each kind of tool call's. */
export type Paints = {
  stops: readonly Rgb[];
  kinds: Record<Kind | 'error', Rgb>;
};

/**
 * A scene to watch beside a session's tank, moved by what the session does. It learns its size
 * from `draw`, in dots (two across and four down a cell), and does nothing until it knows it.
 */
export interface Ambient {
  feed(pulse: Pulse): void;
  step(dt: number, mood: Mood): void;
  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number): void;
}
