import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatNotifier, drawDelay, streamDrawMs } from './chatNotifier';
import { applyChatEvent, initialChat, type ChatEvent } from './chatState';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('tells of the pieces of a reply together', () => {
  const notifier = new ChatNotifier();
  const told = vi.fn();
  notifier.subscribe(told);
  for (let i = 0; i < 50; i++) notifier.soon();
  expect(told).not.toHaveBeenCalled();
  vi.advanceTimersByTime(streamDrawMs);
  expect(told).toHaveBeenCalledTimes(1);
  notifier.soon();
  vi.advanceTimersByTime(streamDrawMs);
  expect(told).toHaveBeenCalledTimes(2);
});

it('waits longer to draw a longer reply', () => {
  expect(drawDelay(0)).toBe(streamDrawMs);
  expect(drawDelay(20_000)).toBe(100);
  expect(drawDelay(200_000)).toBe(200);
  const notifier = new ChatNotifier();
  const told = vi.fn();
  notifier.subscribe(told);
  notifier.soon(200);
  vi.advanceTimersByTime(streamDrawMs);
  expect(told).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(told).toHaveBeenCalledTimes(1);
});

it('tells of anything else at once, and not again for the pieces before it', () => {
  const notifier = new ChatNotifier();
  const told = vi.fn();
  const stop = notifier.subscribe(told);
  notifier.soon();
  notifier.now();
  expect(told).toHaveBeenCalledTimes(1);
  vi.runAllTimers();
  expect(told).toHaveBeenCalledTimes(1);
  stop();
  notifier.now();
  expect(told).toHaveBeenCalledTimes(1);
});

it('gathers the steps of a chat read back, but not its turns and questions', () => {
  const notifier = new ChatNotifier();
  const told = vi.fn();
  notifier.subscribe(told);
  let state = { ...initialChat, phase: 'ready' as const } as typeof initialChat;
  const step = (event: ChatEvent) => {
    const before = state;
    state = applyChatEvent(before, event);
    notifier.after(before, state);
  };
  step({ kind: 'text', text: 'a' });
  expect(told).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 20; i++) step({ kind: 'text', text: `${i}` });
  expect(told).toHaveBeenCalledTimes(1);
  vi.runAllTimers();
  expect(told).toHaveBeenCalledTimes(2);
  expect(state.phase).toBe('working');
});
