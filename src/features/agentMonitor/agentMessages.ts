/**
 * Messages between agents (AW.9): who sent whom what, as one-line summaries. The monitor reads them
 * from the sessions' own records; the app's agent channel (AW.10) hands its messages in through
 * the same `MessageFeed.add`, so both are drawn the same way. Only what the screen shows is kept,
 * in memory: never a message's text.
 */
import { cellLength, clipCells } from './format';
import type { LogLine } from './scene';

/**
 * One side of a message. `session` is the key of the running session it was matched to and
 * `agent` the ID of one of that session's subagents; a side matched to neither has only the name
 * its record gave, and is shown by that name without a character.
 */
export type MessageParty = { session: string | null; agent: string | null; name: string };

/** As the `agent-monitor` crate's `MessageView` sends it. */
export type AgentMessage = {
  /** The same for a message across readings. */
  id: string;
  at: number;
  from: MessageParty;
  to: MessageParty;
  summary: string;
};

/** Where a message came from: the sessions' records, or the app's agent channel. */
export type MessageOrigin = 'transcript' | 'channel';
export type FedMessage = AgentMessage & {
  origin: MessageOrigin;
  /** When the feed first had it, in ms. */
  seenAt: number;
};

/** A session's detail lists this many of its latest messages. */
export const SESSION_MESSAGES = 30;
/** The feed forgets the oldest past this many. */
const FEED_MAX = 300;
/** A message first seen this long after it was sent is old news: the play zone leaves it out. */
const FRESH_AGE_MS = 15_000;

const touches = (m: AgentMessage, session: string) =>
  m.from.session === session || m.to.session === session;

/** Every message the screen knows, oldest first, each once. */
export class MessageFeed {
  private byKey = new Map<string, FedMessage>();
  private sorted: FedMessage[] = [];

  /**
   * The one way in. Messages already known by their origin and ID are updated in place: a
   * reading can match a side that an earlier one could not, or find the sender's summary.
   */
  add(origin: MessageOrigin, messages: readonly AgentMessage[], now: number) {
    if (!messages.length) return;
    for (const m of messages) {
      const key = `${origin}\n${m.id}`;
      const known = this.byKey.get(key);
      this.byKey.set(key, { ...m, origin, seenAt: known?.seenAt ?? now });
    }
    const all = [...this.byKey.entries()].sort(([, a], [, b]) => a.at - b.at);
    for (const [key] of all.slice(0, Math.max(0, all.length - FEED_MAX))) this.byKey.delete(key);
    this.sorted = all.slice(-FEED_MAX).map(([, m]) => m);
  }

  list(): readonly FedMessage[] {
    return this.sorted;
  }

  /** The latest messages a session or its subagents sent or received, oldest first. */
  of(session: string): FedMessage[] {
    return this.sorted.filter((m) => touches(m, session)).slice(-SESSION_MESSAGES);
  }

  /** Messages that arrived within `ms` before `now` and were sent shortly before that. */
  fresh(now: number, ms: number): FedMessage[] {
    return this.sorted.filter(
      (m) => now - m.seenAt >= 0 && now - m.seenAt < ms && m.seenAt - m.at < FRESH_AGE_MS,
    );
  }
}

/** Each message of a reading once: two sessions that both took part list it both. */
export function readingMessages(sessions: readonly { messages: AgentMessage[] }[]) {
  const byId = new Map<string, AgentMessage>();
  for (const s of sessions) for (const m of s.messages) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.at - b.at);
}

/** A screen reader's line for a message. */
export const messageText = (m: AgentMessage) => `${m.from.name} → ${m.to.name}: ${m.summary}`;

/** Names longer than this are cut in a message's line, so the summary keeps some room. */
const NAME_CELLS = 18;

/** The summary keeps this much room before the names are cut. */
const SUMMARY_CELLS = 16;

/**
 * A message's line in `cells`: `from → to: summary`. The summary is cut to what the names leave;
 * when that is too little, the names are cut to a share of the line first. A line too short for
 * any summary keeps the names alone.
 */
export function messageLine(m: AgentMessage, cells: number) {
  const names = cellLength(m.from.name) + cellLength(m.to.name) + 5;
  const cut = cells - names < Math.min(SUMMARY_CELLS, cellLength(m.summary));
  const nameCells = Math.max(4, Math.min(NAME_CELLS, Math.floor((cells - 5) / 3)));
  const from = cut ? clipCells(m.from.name, nameCells) : m.from.name;
  const to = cut ? clipCells(m.to.name, nameCells) : m.to.name;
  const room = cells - cellLength(from) - cellLength(to) - 5;
  return { from, to, summary: room >= 2 ? clipCells(m.summary, room) : '' };
}

/** The log zone's rows: the sessions' events and the messages, in time order, the last `rows`. */
export type LogRow = { message: FedMessage } | { line: LogLine };

export function logRows(
  lines: readonly LogLine[],
  messages: readonly FedMessage[],
  rows: number,
): LogRow[] {
  if (rows <= 0) return [];
  const events: LogRow[] = lines.slice(-rows).map((line) => ({ line }));
  const notes: LogRow[] = messages.slice(-rows).map((message) => ({ message }));
  const at = (row: LogRow) => ('line' in row ? row.line.at : row.message.at);
  // Stable: a message and an event of the same moment keep their own order.
  return [...events, ...notes].sort((a, b) => at(a) - at(b)).slice(-rows);
}

/** Where a side is drawn: a running session's character, or one of its subagents'. */
export type Place<A, S> = { actor: A; sub: S | null };

/**
 * The character a side of a message is, if it is on screen. A subagent no longer drawn (it ended)
 * is shown by its session's character.
 */
export function placeOf<A extends { key: string; subs: ReadonlyMap<string, S> }, S>(
  party: MessageParty,
  actors: readonly A[],
): Place<A, S> | null {
  if (party.session === null) return null;
  const actor = actors.find((a) => a.key === party.session);
  if (!actor) return null;
  return { actor, sub: party.agent === null ? null : (actor.subs.get(party.agent) ?? null) };
}

/** The play zone draws messages only this wide, in cells: a wide monitor, not the smallest one. */
export const PLAY_MESSAGE_COLS = 100;
/** Characters closer than this, in cells, are too close to draw a line between. */
export const MESSAGE_GAP_CELLS = 4;
/** A bubble shorter than this says too little to draw. */
const BUBBLE_MIN_CELLS = 8;
const BUBBLE_MAX_CELLS = 40;

export type Route = { from: number; to: number; bubbleX: number; text: string };

/**
 * How a message is drawn between two characters' centers, in pixels, within `[left, right]`:
 * the line's ends and the bubble's start and text. Null when the zone is too narrow, the two are
 * too close or the bubble would be too short; the message is then left to the log.
 */
export function messageRoute(
  from: number,
  to: number,
  left: number,
  right: number,
  cw: number,
  summary: string,
): Route | null {
  const cols = Math.floor((right - left) / cw);
  if (cols < PLAY_MESSAGE_COLS || Math.abs(to - from) < MESSAGE_GAP_CELLS * cw) return null;
  const room = Math.min(BUBBLE_MAX_CELLS, cols - 4);
  if (room < BUBBLE_MIN_CELLS) return null;
  const text = clipCells(summary, room);
  const width = (cellLength(text) + 2) * cw;
  const mid = (from + to) / 2;
  const bubbleX = Math.max(left, Math.min(right - width, mid - width / 2));
  return { from, to, bubbleX, text };
}
