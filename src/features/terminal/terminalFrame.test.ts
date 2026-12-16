import { expect, it } from 'vitest';
import { sessionEvent } from './terminalFrame';

// Frame 258 holding `hi`, as `ssh/event.rs` lays it out.
const raw = [2, 1, 0, 0, 0, 0, 0, 0, 104, 105];
const frame = { type: 'data', seq: 258, bytes: new Uint8Array([104, 105]) };

it('reads raw output, from a buffer or from plain numbers', () => {
  expect(sessionEvent(new Uint8Array(raw).buffer)).toEqual(frame);
  expect(sessionEvent(raw)).toEqual(frame);
});

it('passes other events through', () => {
  const replay = { type: 'replay', active: true } as const;
  expect(sessionEvent(replay)).toBe(replay);
});
