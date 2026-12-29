import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatQueue, settleMs } from './chatQueue';
import type { ChatPhase } from './chatState';

function made() {
  const chat = {
    phase: 'working' as ChatPhase,
    sent: [] as string[],
    stops: 0,
    works: true,
  };
  const queue = new ChatQueue({
    phase: () => chat.phase,
    send: (text) => {
      if (chat.works) {
        chat.sent.push(text);
        chat.phase = 'working';
      }
      return Promise.resolve(chat.works);
    },
    stop: () => {
      chat.stops++;
      return Promise.resolve();
    },
  });
  /** The turn ends, and the chat waits for a message. */
  const over = async (fine = true) => {
    chat.phase = 'ready';
    queue.turnOver(fine);
    queue.pump();
    await vi.advanceTimersByTimeAsync(settleMs);
  };
  const waiting = () => queue.snapshot().items.map((m) => m.text);
  return { chat, queue, over, waiting };
}

describe('messages sent during a turn', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('joins the turn at once, or waits and goes one at a time as turns end', async () => {
    const { chat, queue, over, waiting } = made();
    await queue.submit('now', [], 'steer');
    expect(chat.sent).toEqual(['now']);
    await queue.submit('first', [], 'queue');
    await queue.submit('second', [], 'queue');
    expect(waiting()).toEqual(['first', 'second']);
    await over();
    expect(chat.sent).toEqual(['now', 'first']);
    await over();
    expect(chat.sent).toEqual(['now', 'first', 'second']);
    expect(waiting()).toEqual([]);
  });

  it('sends at once with no turn running, whichever way was chosen', async () => {
    const { chat, queue } = made();
    chat.phase = 'ready';
    await queue.submit('hello', [], 'queue');
    expect(chat.sent).toEqual(['hello']);
  });

  it('stops the turn for a message that goes first, and does not hold it for that', async () => {
    const { chat, queue, over } = made();
    await queue.submit('later', [], 'queue');
    await queue.submit('stop, do this', [], 'interrupt');
    expect(chat.stops).toBe(1);
    await over(false);
    expect(chat.sent).toEqual(['stop, do this']);
    await over();
    expect(chat.sent).toEqual(['stop, do this', 'later']);
  });

  it('holds what waits after a turn that was stopped, until the user says so', async () => {
    const { chat, queue, over } = made();
    await queue.submit('next', [], 'queue');
    await over(false);
    expect(queue.snapshot().held).toBe(true);
    expect(chat.sent).toEqual([]);
    queue.resume();
    await vi.advanceTimersByTimeAsync(settleMs);
    expect(chat.sent).toEqual(['next']);
    expect(queue.snapshot().held).toBe(false);
  });

  it('puts a message that could not be sent back first and stops there', async () => {
    const { chat, queue, over, waiting } = made();
    await queue.submit('a', [], 'queue');
    await queue.submit('b', [], 'queue');
    chat.works = false;
    await over();
    expect(waiting()).toEqual(['a', 'b']);
    expect(queue.snapshot().held).toBe(true);
  });

  it('gives a message back to be changed, or sends it ahead of its turn', async () => {
    const { chat, queue, waiting } = made();
    await queue.submit('a', [], 'queue');
    await queue.submit('b', [], 'queue');
    const [a, b] = queue.snapshot().items;
    expect(queue.take(a.id)?.text).toBe('a');
    await queue.sendNow(b.id);
    expect(chat.sent).toEqual(['b']);
    expect(waiting()).toEqual([]);
  });

  it('sends nothing once the chat is closed', async () => {
    const { chat, queue, over } = made();
    await queue.submit('a', [], 'queue');
    queue.close();
    await over();
    expect(chat.sent).toEqual([]);
  });
});
