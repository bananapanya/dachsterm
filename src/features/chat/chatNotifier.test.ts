import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatNotifier, streamDrawMs } from './chatNotifier';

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
