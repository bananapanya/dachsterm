import {
  AMBIENT_TURN,
  createAmbient,
  nextAmbient,
  type Ambient,
  type AmbientName,
  type Pulse,
} from './ambient';
import { MessageFeed, readingMessages } from './agentMessages';
import { UseTrend } from './processUse';
import { emberRate, nextOutRate, stepEmbers, type Ember } from './embers';
import { pickEnded } from './ended';
import { pipeShare } from './pipe';
import { kindOf } from './stream';
import type {
  AgentEvent,
  EndedView,
  EventKind,
  SessionView,
  Snapshot,
  SubagentView,
} from './types';
import { addSample, type UsageSample } from './usage';

/** What a character does on screen, from the session's state and its current tool. */
export type Pose = 'think' | 'bash' | 'read' | 'edit' | 'web' | 'tool' | 'wait' | 'idle' | 'sleep';

/** Idle this long, a character falls asleep. */
const SLEEP_MS = 5 * 60_000;
const COMPACT_SHOW = 2.8;
const SUBAGENT_LINGER = 1.6;
const LOG_MAX = 300;

const toolPose: Record<string, Pose> = {
  Bash: 'bash',
  PowerShell: 'bash',
  BashOutput: 'bash',
  Read: 'read',
  Grep: 'read',
  Glob: 'read',
  LS: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  WebFetch: 'web',
  WebSearch: 'web',
  Task: 'think',
  Agent: 'think',
};

/** The pose a tool's name calls for. */
export const toolPoseOf = (name: string): Pose => toolPose[name] ?? 'tool';

export function poseOf(session: SessionView, nowMs: number): Pose {
  if (session.state === 'waiting') return 'wait';
  if (session.state === 'idle') {
    const last = session.lastActivity ?? session.stateSince;
    return last !== null && nowMs - last > SLEEP_MS ? 'sleep' : 'idle';
  }
  const activity = session.activity;
  return activity.kind === 'tool' ? toolPoseOf(activity.name) : 'think';
}

export const busy = (pose: Pose) => pose !== 'wait' && pose !== 'idle' && pose !== 'sleep';

export type Particle =
  | { splash: true; u: number; h: number | null; vu: number; vh: number }
  | { splash: false; u: number; h: number; vh: number; wobble: number };

export type SubActor = {
  view: SubagentView;
  x: number | null;
  phase: number;
  /** How far its pipe reaches, easing toward its context's share. */
  level: number;
  /** Scene time it was seen finished; it blinks out after that. */
  doneAt: number | null;
};

export type Actor = {
  key: string;
  /** The number shown beside the session, the smallest one free when it appeared. */
  number: number;
  session: SessionView;
  level: number;
  velocity: number;
  activity: number;
  phase: number;
  x: number | null;
  targetX: number;
  particles: Particle[];
  compactUntil: number;
  subs: Map<string, SubActor>;
  /** Output tokens a second, smoothed over readings. */
  outRate: number;
  embers: Ember[];
  /** The part of an ember owed to the next step. */
  emberOwed: number;
  /** Scene time the session last started working, for the tank's flash; -1 before that. */
  glowAt: number;
  /** When the session was last read, in ms. */
  seenAt: number;
  /** The scene beside the tank, which one it is, and the scene time it began. */
  ambient: Ambient;
  ambientName: AmbientName;
  ambientSince: number;
  /** Events up to this time (ms) were there when the session appeared: scenes skip them. */
  feedFrom: number;
};

export type LogKind = EventKind | 'attach' | 'end';
export type LogLine = {
  at: number;
  number: number;
  kind: LogKind;
  name: string | null;
  text: string | null;
};

/** What a session's event means to its scene, if anything. */
function pulseOf(e: AgentEvent): Pulse | null {
  if (e.kind === 'tool') return { kind: 'tool', tool: kindOf(e.name ?? '') };
  if (e.kind === 'toolError') return { kind: 'error' };
  if (e.kind === 'prompt') return { kind: 'prompt' };
  if (e.kind === 'compact') return { kind: 'compact' };
  return null;
}

const eventKey = (session: string, e: AgentEvent) =>
  `${session}|${e.at}|${e.kind}|${e.name}|${e.text}`;

/** The sessions as animated actors, and every session's events as one log. */
export class Scene {
  actors: Actor[] = [];
  log: LogLine[] = [];
  /** Seconds the animation has run. */
  clock = 0;
  snapshot: Snapshot | null = null;
  /** Readings of the five-hour limit, for its pace. */
  usage: UsageSample[] = [];
  /** The ended sessions drawn under the table, after the running ones in the selection order. */
  ended: EndedView[] = [];
  /** Messages between agents, from the sessions' records and the app's agent channel. */
  readonly messages = new MessageFeed();
  /** Each session's recent CPU. */
  readonly use = new UseTrend();
  /** The last step was told to keep still (reduced motion). */
  still = false;
  /** The first session each zone shows when they do not all fit (see `crowd.ts`). */
  readonly first = { play: 0, context: 0, table: 0 };
  /** The play zone as last drawn: its characters' share of their full size, and its width. */
  readonly play = { scale: 1, width: 0 };
  private seen = new Set<string>();

  constructor(private readonly random: () => number = Math.random) {}

  receive(snapshot: Snapshot) {
    this.snapshot = snapshot;
    const five = snapshot.usage.fiveHour;
    if (five) {
      const at = snapshot.usage.asOf ?? snapshot.at;
      this.usage = addSample(this.usage, { at, percent: five.usedPercentage });
    }
    const old = new Map(this.actors.map((a) => [a.key, a]));
    const next: Actor[] = [];
    for (const session of snapshot.sessions) {
      const actor = old.get(session.key) ?? this.create(session, next, snapshot.at);
      old.delete(session.key);
      this.update(actor, session, snapshot.at);
      next.push(actor);
    }
    for (const gone of old.values())
      this.push({
        at: snapshot.at,
        number: gone.number,
        kind: 'end',
        name: null,
        text: gone.session.name,
      });
    this.actors = next;
    this.ended = pickEnded(snapshot.ended, snapshot.sessions, snapshot.at);
    this.messages.add('transcript', readingMessages(snapshot.sessions), snapshot.at);
    this.use.add(snapshot.sessions);
    this.collectEvents();
  }

  private create(session: SessionView, taken: Actor[], at: number): Actor {
    const used = new Set([...this.actors, ...taken].map((a) => a.number));
    let number = 1;
    while (used.has(number)) number++;
    const level = session.context.percent / 100;
    // Placed at the session's start, so a first read puts each session before its own events.
    const started = Math.min(at, session.startedAt ?? at);
    this.push({ at: started, number, kind: 'attach', name: session.model, text: session.name });
    const ambientName = nextAmbient(null, this.random());
    return {
      key: session.key,
      number,
      session,
      level,
      velocity: 0,
      activity: 0.4,
      phase: this.random() * 6.28,
      x: null,
      targetX: 0,
      particles: [],
      compactUntil: -1,
      subs: new Map(),
      outRate: 0,
      embers: [],
      emberOwed: 0,
      glowAt: -1,
      seenAt: at,
      ambient: createAmbient(ambientName, Math.floor(this.random() * 2 ** 31)),
      ambientName,
      ambientSince: this.clock,
      feedFrom: at,
    };
  }

  private update(actor: Actor, session: SessionView, at: number) {
    const before = actor.session;
    actor.session = session;
    actor.outRate = nextOutRate(
      actor.outRate,
      session.tokens.output - before.tokens.output,
      (at - actor.seenAt) / 1000,
    );
    actor.seenAt = at;
    if (session.state === 'working' && before.state !== 'working') actor.glowAt = this.clock;
    if (before.state === 'working' && session.state !== 'working')
      actor.ambient.feed({ kind: 'turnEnd' });
    if (session.tools > before.tools) {
      const n = Math.min(4, session.tools - before.tools);
      actor.activity += 0.5;
      this.burst(actor, 2 + n, 1);
    }
    if (session.tokens.output > before.tokens.output) actor.activity += 0.3;
    if (session.compactions > before.compactions) {
      actor.compactUntil = this.clock + COMPACT_SHOW;
      actor.activity += 1.2;
    }
    const listed = new Set<string>();
    for (const view of session.subagents) {
      listed.add(view.id);
      const sub = actor.subs.get(view.id);
      if (sub) {
        if (view.finished && sub.doneAt === null) {
          sub.doneAt = this.clock;
          this.burst(actor, 3, 0);
        }
        sub.view = view;
      } else if (!view.finished) {
        actor.subs.set(view.id, {
          view,
          x: null,
          phase: this.random() * 6.28,
          level: 0,
          doneAt: null,
        });
        this.burst(actor, 4, 3);
      }
    }
    for (const [id, sub] of actor.subs)
      if (!listed.has(id) && sub.doneAt === null) sub.doneAt = this.clock;
  }

  private collectEvents() {
    const live = new Set<string>();
    for (const actor of this.actors) {
      for (const event of actor.session.events) {
        const key = eventKey(actor.key, event);
        live.add(key);
        if (this.seen.has(key)) continue;
        const pulse = event.at > actor.feedFrom ? pulseOf(event) : null;
        if (pulse) actor.ambient.feed(pulse);
        this.push({
          at: event.at,
          number: actor.number,
          kind: event.kind,
          name: event.name,
          text: event.text,
        });
      }
    }
    // Only what the sessions still report can come again; the rest is forgotten.
    this.seen = live;
    this.log.sort((a, b) => a.at - b.at);
    if (this.log.length > LOG_MAX) this.log.splice(0, this.log.length - LOG_MAX);
  }

  private push(line: LogLine) {
    this.log.push(line);
  }

  /** Nothing is going on: every session sleeps, so the scene moves slowly at most. */
  calm(nowMs: number) {
    return this.actors.every(
      (a) => poseOf(a.session, nowMs) === 'sleep' && !a.subs.size && a.compactUntil <= this.clock,
    );
  }

  burst(actor: Actor, splashes: number, bubbles: number) {
    const r = this.random;
    for (let i = 0; i < splashes; i++)
      actor.particles.push({
        splash: true,
        u: r(),
        h: null,
        vu: (r() - 0.5) * 0.24,
        vh: 0.18 + r() * 0.32,
      });
    for (let i = 0; i < bubbles; i++)
      actor.particles.push({
        splash: false,
        u: 0.1 + r() * 0.8,
        h: r() * 0.05,
        vh: 0.1 + r() * 0.18,
        wobble: r() * 6,
      });
  }

  /**
   * Advances the animation by `dt` seconds. `still` (reduced motion) jumps to the values and
   * stops every movement.
   */
  step(dt: number, nowMs: number, still: boolean) {
    this.clock += dt;
    this.still = still;
    for (const actor of this.actors) {
      const target = Math.min(1, actor.session.context.percent / 100);
      for (const sub of actor.subs.values()) {
        const share = pipeShare(sub.view.contextUsed);
        sub.level = still ? share : sub.level + (share - sub.level) * Math.min(1, dt * 2);
      }
      for (const [id, sub] of actor.subs)
        if (sub.doneAt !== null && this.clock - sub.doneAt > SUBAGENT_LINGER) actor.subs.delete(id);
      if (still) {
        actor.level = target;
        actor.velocity = 0;
        actor.activity = 0;
        actor.particles = [];
        actor.embers = [];
        actor.emberOwed = 0;
        continue;
      }
      const working = busy(poseOf(actor.session, nowMs));
      this.stepAmbient(actor, dt, working);
      actor.activity *= Math.exp(-dt * 0.7);
      if (working) actor.activity = Math.max(actor.activity, 0.3);
      actor.activity = Math.min(actor.activity, 2.2);
      actor.velocity += ((target - actor.level) * 10 - actor.velocity * 3.2) * dt;
      actor.level = Math.max(0, Math.min(1.02, actor.level + actor.velocity * dt));
      this.moveParticles(actor, dt);
      const embers = stepEmbers(
        actor.embers,
        actor.emberOwed,
        dt,
        actor.level,
        emberRate(actor.outRate, working),
        this.random,
      );
      actor.embers = embers.embers;
      actor.emberOwed = embers.owed;
      if (working && this.random() < dt * 1.2) this.burst(actor, 1, 0);
      if (working && this.random() < dt * 0.6) this.burst(actor, 0, 1);
    }
  }

  /** Runs the actor's scene, and hands over to another scene when its turn is up. */
  private stepAmbient(actor: Actor, dt: number, working: boolean) {
    if (this.clock - actor.ambientSince > AMBIENT_TURN) {
      actor.ambientName = nextAmbient(actor.ambientName, this.random());
      actor.ambient = createAmbient(actor.ambientName, Math.floor(this.random() * 2 ** 31));
      actor.ambientSince = this.clock;
    }
    actor.ambient.step(dt, { working, outRate: actor.outRate });
  }

  private moveParticles(actor: Actor, dt: number) {
    const level = actor.level;
    for (const p of actor.particles) {
      if (p.splash) {
        if (p.h === null) p.h = level;
        p.vh -= 1.1 * dt;
        p.h += p.vh * dt;
        p.u += p.vu * dt;
      } else {
        p.h += p.vh * dt;
        p.u += Math.sin(this.clock * 4 + p.wobble) * 0.03 * dt;
      }
    }
    actor.particles = actor.particles.filter((p) =>
      p.splash
        ? !(p.vh < 0 && p.h !== null && p.h < level - 0.01) && p.u > 0 && p.u < 1
        : level > 0.05 && p.h < level - 0.015,
    );
  }
}
