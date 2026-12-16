import type { MonitorPalette } from '../../themes/adapters/agentMonitor';
import type { AgentProgram } from '../../lib/agentResume';
import type { Grid } from './grid';
import { codexHeadroom, codexMap } from './codexCharacter';
import { HATS, miniHatOf, miniMap } from './hats';
import { busy, type Actor, type Pose, type SubActor } from './scene';

/**
 * The character, after the block-letter character on Claude Code's start screen (`▐▛███▜▌`,
 * `▝▜█████▛▘`, `▘▘ ▝▝`): 18 by 5 pixels with black eyes, and three rows above it for a hat or raised
 * hands. Every session gets its own hat or glasses, tempo and favourite idle move; what it wears
 * never changes its shape.
 */
const WIDTH = 18;
const HEAD = 3;
export const CHARACTER_ROWS = HEAD + 5;

export type Arm = 'out' | 'mid' | 'up';
export type Frame = {
  eyes: 'open' | 'closed';
  /** Where the eyes look: -1 left, 1 right. */
  eyeDx: -1 | 0 | 1;
  left: Arm;
  right: Arm;
  legs: 'stand' | 'step';
  /** The top row pressed down: landing, sleeping. */
  squash: boolean;
  accessory: number;
};

const ARM_ROW: Record<Arm, number> = { out: 2, mid: 1, up: 0 };

/** The character's pixels: `#` body, `o` eye, `-` closed eye, other letters a hat's colors. */
export function characterMap(f: Frame): string[] {
  const rows = Array.from({ length: CHARACTER_ROWS }, () => Array<string>(WIDTH).fill('.'));
  const put = (r: number, c: number, ch: string) => {
    if (r >= 0 && r < rows.length && c >= 0 && c < WIDTH) rows[r][c] = ch;
  };
  for (let r = f.squash ? 1 : 0; r < 4; r++) for (let c = 3; c <= 14; c++) put(HEAD + r, c, '#');
  /** `side` -1 is the left arm. A raised arm goes up and out from the shoulder, as in `\o/`. */
  const arm = (level: Arm, side: -1 | 1) => {
    const at = (offset: number) => (side < 0 ? 2 - offset : 15 + offset);
    if (level === 'up' && !f.squash) {
      put(HEAD + 1, at(0), '#');
      put(HEAD, at(1), '#');
      put(HEAD - 1, at(2), '#');
      return;
    }
    const row = level === 'up' ? 1 : ARM_ROW[level];
    put(HEAD + row, at(0), '#');
    put(HEAD + row, at(1), '#');
  };
  arm(f.left, -1);
  arm(f.right, 1);
  const eye = f.eyes === 'open' ? 'o' : '-';
  put(HEAD + 1, 5 + f.eyeDx, eye);
  put(HEAD + 1, 12 + f.eyeDx, eye);
  for (const c of f.legs === 'stand' ? [4, 6, 11, 13] : [5, 7, 10, 12]) put(HEAD + 4, c, '#');
  const hat = HATS[f.accessory % HATS.length];
  hat.forEach((line, r) => {
    // A pressed-down head carries its hat one row lower.
    const row = r < HEAD && f.squash ? r + 1 : r;
    [...line].forEach((ch, c) => ch !== '.' && put(row, c, ch));
  });
  return rows.map((r) => r.join(''));
}

/**
 * Rows above the body a hat (or a raised hand) takes, for what is drawn over the character. A
 * Codex session's character has its own shape ([`codexMap`]).
 */
export function headroom(accessory: number, program: AgentProgram = 'claude') {
  if (program === 'codex') return codexHeadroom(accessory);
  const hat = HATS[accessory % HATS.length];
  const first = hat.findIndex((line) => /[^.]/.test(line));
  return first < 0 || first >= HEAD ? 1 : HEAD - first;
}

export type Quirk = 'hop' | 'look' | 'wave' | 'dance' | 'stretch';
const QUIRKS: readonly Quirk[] = ['hop', 'look', 'wave', 'dance', 'stretch'];

export type Personality = {
  accessory: number;
  /** The idle move it makes most. */
  quirk: Quirk;
  /** How fast it moves, around 1. */
  tempo: number;
  /** Seconds between blinks. */
  blink: number;
  phase: number;
};

/** The hat follows the session's number, so sessions on screen together never share one. */
export function personalityOf(number: number, key: string): Personality {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h >>>= 0;
  return {
    accessory: (number - 1) % HATS.length,
    quirk: QUIRKS[h % QUIRKS.length],
    tempo: 0.8 + ((h >>> 8) % 45) / 100,
    blink: 2.6 + ((h >>> 16) % 17) / 10,
    phase: (h % 997) / 100,
  };
}

type Beat = Quirk | 'rest';

/** What a character is doing between frames. */
export type Mood = {
  pose: Pose | null;
  errors: number;
  beat: Beat;
  beatStart: number;
  beatEnd: number;
  /** Scene times of a finished turn, a new error and its arrival. */
  cheerAt: number;
  shakeAt: number;
  waveAt: number;
  facing: -1 | 1;
};

const CHEER = 1.5;
const SHAKE = 0.6;
const WAVE = 1.8;
const NEVER = -1e9;

export const newMood = (t: number): Mood => ({
  pose: null,
  errors: -1,
  beat: 'rest',
  beatStart: t,
  beatEnd: t + 1,
  cheerAt: NEVER,
  shakeAt: NEVER,
  waveAt: t,
  facing: 1,
});

/** A finished turn cheers, a new tool error shakes, and an idle character picks its next move. */
export function react(
  mood: Mood,
  look: Personality,
  pose: Pose,
  errors: number,
  t: number,
  random: () => number,
) {
  if (mood.pose !== null && busy(mood.pose) && pose === 'idle') mood.cheerAt = t;
  if (mood.errors >= 0 && errors > mood.errors) mood.shakeAt = t;
  mood.pose = pose;
  mood.errors = errors;
  if (t < mood.beatEnd) return;
  const r = random();
  const beat: Beat =
    r < 0.45 ? 'rest' : r < 0.75 ? look.quirk : QUIRKS[Math.floor(random() * QUIRKS.length)];
  mood.beat = beat;
  mood.beatStart = t;
  mood.beatEnd = t + (beat === 'rest' ? 2.5 + random() * 2.5 : 1.6 + random() * 0.8);
}

/** A frame and its offset in pixels of the character. */
export type Motion = { frame: Frame; dx: number; dy: number };

export function motionOf(
  look: Personality,
  mood: Mood,
  pose: Pose,
  t: number,
  moving: boolean,
): Motion {
  const tt = t * look.tempo + look.phase;
  const frame: Frame = {
    eyes: 'open',
    eyeDx: 0,
    left: 'out',
    right: 'out',
    legs: 'stand',
    squash: false,
    accessory: look.accessory,
  };
  const m: Motion = { frame, dx: 0, dy: 0 };
  const alternate = (hz: number) => Math.floor(tt * hz) % 2 === 1;
  /** A hop of `height` pixels, `s` counting hops; it lands pressed down. */
  const hop = (s: number, height: number) => {
    const u = s - Math.floor(s);
    m.dy = -Math.sin(Math.PI * u) * height;
    frame.squash = u < 0.1;
  };
  const since = (at: number) => t - at;

  if (since(mood.shakeAt) < SHAKE) {
    m.dx = Math.floor(t * 24) % 2 ? 0.5 : -0.5;
    frame.eyes = 'closed';
    frame.left = frame.right = 'mid';
    return m;
  }
  if (pose === 'sleep') {
    frame.squash = true;
    frame.eyes = 'closed';
    return m;
  }
  if (moving) {
    const step = alternate(8);
    frame.legs = step ? 'step' : 'stand';
    m.dy = step ? -0.25 : 0;
    frame.eyeDx = mood.facing;
    frame.left = step ? 'mid' : 'out';
    frame.right = step ? 'out' : 'mid';
  } else if (since(mood.cheerAt) < CHEER) {
    hop(since(mood.cheerAt) * 2.4, 1.6);
    frame.left = frame.right = 'up';
    frame.eyes = 'closed';
    return m;
  } else if (pose === 'wait') {
    hop(tt * 1.6, 0.9);
    frame.left = 'up';
    frame.right = alternate(4) ? 'up' : 'mid';
  } else if (since(mood.waveAt) < WAVE) {
    frame.right = alternate(4) ? 'up' : 'mid';
  } else if (pose === 'think') {
    m.dy = -(1 + Math.sin(tt * 2.2)) * 0.3;
    frame.right = 'mid';
    frame.eyeDx = ([-1, 0, 1, 0] as const)[Math.floor(tt * 0.8) % 4];
  } else if (pose === 'read') {
    frame.left = frame.right = 'mid';
    frame.eyeDx = ([-1, 0, 1, 0] as const)[Math.floor(tt * 1.6) % 4];
  } else if (busy(pose)) {
    const k = alternate(pose === 'edit' ? 8 : 6);
    frame.left = k ? 'mid' : 'out';
    frame.right = k ? 'out' : 'mid';
    m.dy = k ? -0.15 : 0;
    if (pose === 'web') frame.eyeDx = ([-1, 0, 1, 0] as const)[Math.floor(tt * 2) % 4];
  } else {
    const s = since(mood.beatStart);
    const length = Math.max(0.1, mood.beatEnd - mood.beatStart);
    switch (mood.beat) {
      case 'look':
        frame.eyeDx = s < length / 2 ? -1 : 1;
        break;
      case 'hop':
        hop(s * 1.5, 1);
        break;
      case 'wave':
        frame.right = alternate(4) ? 'up' : 'mid';
        break;
      case 'dance': {
        const k = alternate(4);
        m.dx = k ? 0.5 : -0.5;
        frame.left = k ? 'up' : 'out';
        frame.right = k ? 'out' : 'up';
        frame.legs = k ? 'step' : 'stand';
        break;
      }
      case 'stretch':
        frame.left = frame.right = 'up';
        frame.eyes = 'closed';
        m.dy = -Math.sin((Math.PI * s) / length) * 0.5;
        break;
      case 'rest':
        break;
    }
  }
  if (frame.eyes === 'open' && tt % look.blink < 0.14) frame.eyes = 'closed';
  return m;
}

const moods = new WeakMap<Actor, Mood>();

/** Draws one session's character at `x` with its feet on `ground`, and moves its mood on. */
export function drawCharacter(
  grid: Grid,
  actor: Actor,
  pose: Pose,
  x: number,
  ground: number,
  t: number,
  move: { moving: boolean; direction: number; flash: boolean; glare?: -1 | 1 },
  scale: number,
) {
  const p = grid.palette;
  const look = personalityOf(actor.number, actor.key);
  let mood = moods.get(actor);
  if (!mood) {
    mood = newMood(t);
    moods.set(actor, mood);
  }
  if (move.direction) mood.facing = move.direction < 0 ? -1 : 1;
  react(mood, look, pose, actor.session.errors, t, Math.random);
  const { frame, dx, dy } = motionOf(look, mood, pose, t, move.moving);
  // Glaring at the session that edits the same file.
  if (move.glare && !move.moving && frame.eyes === 'open') frame.eyeDx = move.glare;
  const sx = (grid.cw / 2) * scale;
  const sy = (grid.ch / 2) * scale;
  const codex = actor.session.program === 'codex';
  const body = move.flash ? p.title : codex ? p.codex : p.character;
  const top = ground - CHARACTER_ROWS * sy;
  const left = x + dx * sx;
  const map = codex ? codexMap(frame) : characterMap(frame);
  grid.pixels(map, left, top + dy * sy, lookColors(p, body), scale, scale);
  // A closed eye is a short line low in its pixel.
  map.forEach((row, r) => {
    for (let c = row.indexOf('-'); c >= 0; c = row.indexOf('-', c + 1))
      grid.pixels(
        ['#'],
        left + c * sx,
        top + (r + dy + 0.55) * sy,
        { '#': p.eye },
        scale,
        0.3 * scale,
      );
  });
}

/** The colors the letters of a character's pixels name, with `body` for its body. */
function lookColors(p: MonitorPalette, body: string): Record<string, string> {
  return {
    '#': body,
    '-': body,
    o: p.eye,
    w: p.glint,
    b: p.blue,
    m: p.magenta,
    r: p.error,
    g: p.green,
    y: p.yellow,
    c: p.cyan,
    k: p.dim,
  };
}

/** A subagent's pixels are this share of a session character's: a child beside an adult. */
export const MINI_SCALE = 0.6;

/** A subagent's small character, its feet on `ground`; one of a type wears the same hat. */
export function drawMini(
  grid: Grid,
  sub: SubActor,
  x: number,
  ground: number,
  step: boolean,
  active: boolean,
  scale: number,
) {
  const size = MINI_SCALE * scale;
  const map = miniMap(miniHatOf(sub.view.agentType ?? sub.view.id), step);
  const top = ground - map.length * (grid.ch / 2) * size;
  grid.pixels(
    map,
    x,
    top,
    lookColors(grid.palette, active ? grid.palette.subagent : grid.palette.title),
    size,
    size,
  );
}
