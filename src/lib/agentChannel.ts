import { listen } from '@tauri-apps/api/event';
import { useSyncExternalStore } from 'react';
import type { ChannelJoin } from './agentLine';
import { call, desktop } from './ipc';

/**
 * The agent channel (AW.10) as the screens see it: who is in it, the summaries of the latest
 * messages, and whether it stopped. Message texts stay in the backend until their reader takes
 * them; the screens get the first line, shortened, as the agent monitor shows its own.
 */
export type ChannelProgram = 'claude' | 'codex';
export type ChannelParty = { session: string | null; agent: null; name: string };
export type ChannelMember = {
  member: string;
  /** The terminal tab the session runs in. */
  tab: string;
  name: string;
  program: ChannelProgram;
  /** The agent monitor's machine ID. */
  machine: string;
  /** False until the tab's shell or server side is ready. */
  ready: boolean;
  /** The agent monitor's key of the session, once matched. */
  session: string | null;
  /** The MCP methods its agent called, by name. */
  methods: string[];
};
/** Shaped like the agent monitor's messages, so its feed takes them as they are. */
export type ChannelMessage = {
  id: string;
  at: number;
  from: ChannelParty;
  to: ChannelParty;
  summary: string;
};
export type ChannelState = {
  port: number | null;
  /** The two sessions whose exchange stopped the channel. */
  paused: [string, string] | null;
  members: ChannelMember[];
  messages: ChannelMessage[];
};
type NoticeParty = { member: string; tab: string; name: string };
/** The backend's event: who wrote to whom, never what. */
export type ChannelNotice =
  | { kind: 'message'; from: NoticeParty; to: NoticeParty }
  | { kind: 'paused'; between: [string, string] }
  | { kind: 'changed' };

export type ChannelPlace =
  | { kind: 'local'; targetId: string; folder: string | null }
  | { kind: 'ssh'; connectionId: string; folder: string };

export const channelEvent = 'agent-channel';
const empty: ChannelState = { port: null, paused: null, members: [], messages: [] };

export const joinChannel = (request: {
  tab: string;
  name: string;
  program: ChannelProgram;
  place: ChannelPlace;
}) => call<ChannelJoin>('agent_channel_join', { request });
export const leaveChannel = (member: string) => call<boolean>('agent_channel_leave', { member });
export const resumeChannel = () => call<void>('agent_channel_resume');
/** The user typed in a member's tab: its exchanges with others count from zero again. */
export const channelInput = (member: string) => call<void>('agent_channel_input', { member });

let state = empty;
const listeners = new Set<() => void>();
let stopListening: Promise<() => void> | null = null;
let reading: Promise<void> | null = null;

/** Reads the state again; a reading already under way serves the asker too. */
export function refreshChannel(): Promise<void> {
  if (!desktop) return Promise.resolve();
  reading ??= call<ChannelState>('agent_channel_state')
    .then((next) => {
      state = next;
      listeners.forEach((listener) => listener());
    })
    .catch(() => {
      // The next event or reading tries again; the screens keep what they showed.
    })
    .finally(() => {
      reading = null;
    });
  return reading;
}

/** Each window keeps its own copy, read again on every event while anything watches it. */
export function subscribeChannel(listener: () => void) {
  listeners.add(listener);
  if (desktop && !stopListening) {
    stopListening = listen(channelEvent, () => void refreshChannel());
    void refreshChannel();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size || !stopListening) return;
    void stopListening.then((stop) => stop());
    stopListening = null;
  };
}
export const channelSnapshot = () => state;

/** What a screen shows of the channel and may do to it. */
export type ChannelView = {
  state: ChannelState;
  leave: (member: string) => unknown;
  resume: () => unknown;
  refresh: () => unknown;
};

export function useAgentChannel(): ChannelView {
  const current = useSyncExternalStore(subscribeChannel, channelSnapshot);
  return { state: current, leave: leaveChannel, resume: resumeChannel, refresh: refreshChannel };
}

/** Checks the backend's event before it reaches a screen. */
export function parseChannelNotice(payload: unknown): ChannelNotice | null {
  if (!payload || typeof payload !== 'object') return null;
  const notice = payload as Record<string, unknown>;
  const party = (value: unknown): value is NoticeParty => {
    const p = value as Record<string, unknown> | null;
    return (
      !!p && typeof p.member === 'string' && typeof p.tab === 'string' && typeof p.name === 'string'
    );
  };
  if (notice.kind === 'message' && party(notice.from) && party(notice.to))
    return { kind: 'message', from: notice.from, to: notice.to };
  if (
    notice.kind === 'paused' &&
    Array.isArray(notice.between) &&
    notice.between.length === 2 &&
    notice.between.every((name) => typeof name === 'string')
  )
    return { kind: 'paused', between: [notice.between[0], notice.between[1]] };
  if (notice.kind === 'changed') return { kind: 'changed' };
  return null;
}
