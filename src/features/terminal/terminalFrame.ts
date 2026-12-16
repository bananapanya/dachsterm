import type { SessionEvent } from './sessionTypes';

/** The frame's number, in front of the bytes of raw output. */
const HEADER = 8;

/**
 * What a terminal's channel delivers: an event, or a long piece of output as raw bytes (`Event::body`
 * in `ssh/event.rs`). Raw bytes are an `ArrayBuffer`, or plain numbers where the web view falls back
 * to message passing.
 */
export type SessionMessage = SessionEvent | ArrayBuffer | number[];

export function sessionEvent(message: SessionMessage): SessionEvent {
  if (!(message instanceof ArrayBuffer) && !Array.isArray(message)) return message;
  const raw = new Uint8Array(message);
  const seq = Number(new DataView(raw.buffer).getBigUint64(0, true));
  return { type: 'data', seq, bytes: raw.subarray(HEADER) };
}
