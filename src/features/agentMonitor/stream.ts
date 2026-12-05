/**
 * The tool stream: a session's tool calls as waves that flow left, the right end being now. Each
 * call raises a wave of its own kind's wavelength, which settles into ripples when the call ends;
 * waves that overlap add up. A subagent's run lies under them as a lower, darker ripple, and
 * thinking between calls breathes as a low slow wave.
 */
import type { LogLine } from './scene';
import type { SessionView } from './types';
import { hash } from './tank';

/** What kind of call a wave is, which sets its color and wavelength. */
export type Kind = 'read' | 'edit' | 'bash' | 'web' | 'agent' | 'tool';

/** Wave frequencies in cycles a second: reads ripple, agents swell. */
const FREQ: Record<Kind, number> = {
  read: 0.75,
  edit: 0.52,
  bash: 0.36,
  web: 0.95,
  agent: 0.2,
  tool: 0.62,
};

const kinds: Record<string, Kind> = {
  Read: 'read',
  NotebookRead: 'read',
  Grep: 'read',
  Glob: 'read',
  LS: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'bash',
  BashOutput: 'bash',
  PowerShell: 'bash',
  WebFetch: 'web',
  WebSearch: 'web',
  Task: 'agent',
  Agent: 'agent',
};

export const kindOf = (tool: string): Kind => kinds[tool] ?? 'tool';

/** A call in seconds; `end` is null while it runs. */
export type Call = {
  start: number;
  end: number | null;
  kind: Kind;
  failed: boolean;
  /** A subagent's run, drawn under the session's own calls. */
  sub: boolean;
  seed: number;
};

/** A prompt (bright) or the session stopping to wait (dim), as a line across the stream. */
export type StreamMark = { at: number; prompt: boolean };

export type Stream = {
  calls: Call[];
  marks: StreamMark[];
  /** Spans from a prompt to the last thing the session did for it; the last is open while working. */
  turns: { start: number; end: number | null }[];
};

/** A call no later line closed: it is shown this long, in seconds. */
const LONE_CALL = 2;
/** The longest a call is held open by a slow next line, in seconds. */
const LONGEST_CALL = 30;
/** A call that ended at once still shows a short rise. */
const SHORTEST_CALL = 0.4;

/**
 * A session's calls, marks and turns from its log lines (any order), in seconds. A tool call runs
 * until the session's next line. The session's last call is still running when the session says
 * it is in a tool; a failed result marks the call before it.
 */
export function streamOf(lines: readonly LogLine[], session: SessionView): Stream {
  const sorted = [...lines]
    .filter((l) => l.kind !== 'attach' && l.kind !== 'end')
    .sort((a, b) => a.at - b.at);
  const calls: Call[] = [];
  const marks: StreamMark[] = [];
  const turns: Stream['turns'] = [];
  const working = session.state === 'working';
  const inTool = working && session.activity.kind === 'tool';
  let lastTool = -1;
  sorted.forEach((l, k) => {
    if (l.kind === 'tool') lastTool = k;
  });
  const openSubs: Call[] = [];
  sorted.forEach((line, k) => {
    const at = line.at / 1000;
    const next = sorted[k + 1];
    if (line.kind === 'tool') {
      const live =
        inTool && k === lastTool && !sorted.slice(k + 1).some((l) => l.kind === 'prompt');
      const end = live
        ? null
        : next
          ? Math.min(at + LONGEST_CALL, Math.max(at + SHORTEST_CALL, next.at / 1000))
          : at + LONE_CALL;
      calls.push({
        start: at,
        end,
        kind: kindOf(line.name ?? ''),
        failed: false,
        sub: false,
        seed: line.at,
      });
    } else if (line.kind === 'toolError') {
      for (let i = calls.length - 1; i >= 0; i--)
        if (!calls[i].sub) {
          calls[i].failed = true;
          break;
        }
    } else if (line.kind === 'subagentStart') {
      const call: Call = {
        start: at,
        end: null,
        kind: 'agent',
        failed: false,
        sub: true,
        seed: line.at,
      };
      calls.push(call);
      openSubs.push(call);
    } else if (line.kind === 'subagentEnd') {
      const call = openSubs.shift();
      if (call) call.end = Math.max(call.start + SHORTEST_CALL, at);
    } else if (line.kind === 'prompt') {
      marks.push({ at, prompt: true });
      turns.push({ start: at, end: at });
    } else if (line.kind === 'waiting') {
      marks.push({ at, prompt: false });
    }
    const turn = turns.at(-1);
    if (turn && line.kind !== 'prompt') turn.end = at;
  });
  // Subagents the session no longer runs are over; ones it still runs keep going.
  const running = session.subagents.filter((s) => !s.finished).length;
  openSubs.forEach((call, k) => {
    if (k >= running) call.end = call.start + LONE_CALL;
  });
  const turn = turns.at(-1);
  if (turn && working) turn.end = null;
  return { calls, marks, turns };
}

/** Whether the session was in a turn at `ts` seconds. */
export const inTurnAt = (turns: Stream['turns'], ts: number) =>
  turns.some((t) => ts >= t.start && (t.end === null || ts <= t.end));

/** The stream at `ts` seconds: the session's wave and the subagent layer under it. */
export type Sample = {
  /** The session's wave, -1 to 1, and how strong it is, 0 to 1. */
  value: number;
  strength: number;
  kind: Kind | null;
  failed: boolean;
  live: boolean;
  /** The subagent layer. */
  subValue: number;
  subStrength: number;
};

/**
 * The waves at `ts` seconds: each call rises smoothly over 0.3 s, runs at its kind's frequency
 * (a failed one as a broken saw) and fades over about a second after it ends. `t` is the
 * animation clock, which sways and swells the calls still running.
 */
export function sampleAt(calls: readonly Call[], ts: number, t: number): Sample {
  const out: Sample = {
    value: 0,
    strength: 0,
    kind: null,
    failed: false,
    live: false,
    subValue: 0,
    subStrength: 0,
  };
  for (const c of calls) {
    if (ts < c.start) continue;
    const rel = ts - c.start;
    let envelope: number;
    if (c.end !== null && ts > c.end) envelope = Math.exp(-(ts - c.end) / 1.1);
    else {
      const a = Math.min(1, rel / 0.3);
      envelope = a * a * (3 - 2 * a);
    }
    if (envelope < 0.03) continue;
    const live = c.end === null;
    const wave = c.failed
      ? hash(c.seed, Math.floor(rel * 9), 3) * 2 - 1
      : Math.sin(
          Math.PI * 2 * FREQ[c.kind] * rel +
            (live ? 0.35 * Math.sin(t * 1.7 + rel * 0.4) : 0) +
            hash(c.seed, 0, 1) * 6.28,
        );
    const swell = live ? 0.78 + 0.22 * Math.sin(t * 4.5 - rel * 1.5) : 0.82;
    if (c.sub) {
      out.subValue += wave * envelope * swell;
      out.subStrength = Math.max(out.subStrength, envelope);
      continue;
    }
    out.value += wave * envelope * swell;
    if (envelope > out.strength) {
      out.strength = envelope;
      out.kind = c.kind;
      out.failed = c.failed;
      out.live = live;
    }
  }
  out.value = Math.max(-1, Math.min(1, out.value));
  out.subValue = Math.max(-1, Math.min(1, out.subValue));
  return out;
}
