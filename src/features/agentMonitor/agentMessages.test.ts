import { describe, expect, it } from 'vitest';
import {
  logRows,
  MessageFeed,
  messageLine,
  messageRoute,
  MESSAGE_GAP_CELLS,
  PLAY_MESSAGE_COLS,
  placeOf,
  readingMessages,
  SESSION_MESSAGES,
  type AgentMessage,
  type MessageParty,
} from './agentMessages';
import { cellLength } from './format';
import type { LogLine } from './scene';

const party = (name: string, session: string | null = null, agent: string | null = null) =>
  ({ session, agent, name }) satisfies MessageParty;

const message = (id: string, at: number, over: Partial<AgentMessage> = {}): AgentMessage => ({
  id,
  at,
  from: party('lead', 'local/a'),
  to: party('worker', 'local/b'),
  summary: `summary ${id}`,
  ...over,
});

describe('message feed', () => {
  it('takes each message once from every source, and keeps its first sight', () => {
    const feed = new MessageFeed();
    const m = message('m1', 100);
    // Both sessions of a reading list it.
    feed.add('transcript', readingMessages([{ messages: [m] }, { messages: [m] }]), 1_000);
    expect(feed.list()).toHaveLength(1);
    // A later reading matched the receiver and found the sender's summary.
    feed.add('transcript', [{ ...m, summary: 'Merge done' }], 5_000);
    expect(feed.list()).toEqual([
      { ...m, summary: 'Merge done', origin: 'transcript', seenAt: 1_000 },
    ]);
    // The channel's messages go in the same way, beside the records'.
    feed.add('channel', [message('m1', 200)], 6_000);
    expect(feed.list().map((x) => x.origin)).toEqual(['transcript', 'channel']);
  });

  it('gives a session the latest of its own and the play zone only new ones', () => {
    const feed = new MessageFeed();
    const many = Array.from({ length: 40 }, (_, i) => message(`m${i}`, i * 10));
    feed.add('transcript', many, 1_000);
    feed.add(
      'transcript',
      [message('other', 5, { from: party('x', 'local/x'), to: party('gone') })],
      1_000,
    );
    expect(feed.of('local/b')).toHaveLength(SESSION_MESSAGES);
    expect(feed.of('local/b')[0].id).toBe('m10');
    expect(feed.of('local/x').map((m) => m.id)).toEqual(['other']);
    // Seen within the window and sent shortly before it was seen.
    const now = 20_000;
    feed.add('transcript', [message('new', 19_900)], 19_950);
    feed.add('transcript', [message('stale', 19_950 - 60_000)], 19_950);
    expect(feed.fresh(now, 4_500).map((m) => m.id)).toEqual(['new']);
    expect(feed.fresh(now + 10_000, 4_500)).toEqual([]);
  });
});

describe('message lines', () => {
  it('cut the summary first when the line is short, then the names', () => {
    const m = message('m', 0, {
      from: party('dachsterm-workspace-lead'),
      to: party('am-worker'),
      summary: '병합을 마쳤고 검증도 통과했습니다',
    });
    const wide = messageLine(m, 120);
    expect(wide).toEqual({
      from: 'dachsterm-workspace-lead',
      to: 'am-worker',
      summary: '병합을 마쳤고 검증도 통과했습니다',
    });
    const narrow = messageLine(m, 40);
    expect(narrow.to).toBe('am-worker');
    expect(narrow.from.endsWith('…')).toBe(true);
    expect(narrow.summary.endsWith('…')).toBe(true);
    const used = cellLength(narrow.from) + cellLength(narrow.to) + cellLength(narrow.summary) + 5;
    expect(used).toBeLessThanOrEqual(40);
    // Too short for any summary: the names alone.
    expect(messageLine(m, 14).summary).toBe('');
  });

  it('put messages among the events by time, the last rows only', () => {
    const line = (at: number): LogLine => ({
      at,
      number: 1,
      kind: 'tool',
      name: 'Read',
      text: null,
    });
    const feed = new MessageFeed();
    feed.add('transcript', [message('a', 15), message('b', 35)], 0);
    const rows = logRows([line(10), line(20), line(30), line(40)], feed.list(), 4);
    expect(rows.map((r) => ('line' in r ? `e${r.line.at}` : r.message.id))).toEqual([
      'e20',
      'e30',
      'b',
      'e40',
    ]);
    expect(logRows([line(1)], feed.list(), 0)).toEqual([]);
  });
});

describe('message places', () => {
  type Sub = { id: string };
  const actors = [
    { key: 'local/a', subs: new Map<string, Sub>([['x1', { id: 'x1' }]]) },
    { key: 'local/b', subs: new Map<string, Sub>() },
  ];

  it('find a session or one of its subagents, and nothing for a side not matched', () => {
    expect(placeOf(party('lead', 'local/a'), actors)).toEqual({ actor: actors[0], sub: null });
    expect(placeOf(party('find', 'local/a', 'x1'), actors)?.sub).toEqual({ id: 'x1' });
    // A subagent that has ended is drawn by its session.
    expect(placeOf(party('old', 'local/a', 'x9'), actors)).toEqual({ actor: actors[0], sub: null });
    expect(placeOf(party('worker-9'), actors)).toBeNull();
    expect(placeOf(party('gone', 'local/z'), actors)).toBeNull();
  });

  it('leave out the play zone line when the zone or the gap is too small', () => {
    const cw = 8;
    const wide = PLAY_MESSAGE_COLS * cw + 100;
    const route = messageRoute(100, 400, 0, wide, cw, 'Merge done, all checks green');
    expect(route).toMatchObject({ from: 100, to: 400, text: 'Merge done, all checks green' });
    expect(route!.bubbleX).toBeGreaterThanOrEqual(0);
    // A zone narrower than the threshold.
    expect(messageRoute(100, 400, 0, PLAY_MESSAGE_COLS * cw - cw, cw, 'x')).toBeNull();
    // Two characters side by side.
    expect(messageRoute(100, 100 + (MESSAGE_GAP_CELLS - 1) * cw, 0, wide, cw, 'x')).toBeNull();
    // A long summary is cut to the bubble, which stays inside the zone.
    const long = messageRoute(wide - 20, 10, 0, wide, cw, 'x'.repeat(200))!;
    expect(long.text.endsWith('…')).toBe(true);
    expect(long.bubbleX + (cellLength(long.text) + 2) * cw).toBeLessThanOrEqual(wide);
  });
});
