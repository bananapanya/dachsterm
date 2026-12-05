import { useEffect } from 'react';
import { emitTo } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { chatSummary } from '../features/chat/chatStatus';
import { chatName } from '../features/chat/chatPlace';
import type { ChatSession } from '../features/chat/chatSession';
import { gitStatusText } from '../features/git/gitStatus';
import { gitStatusOf } from '../features/git/useGitStatus';
import { signWaiting } from '../features/terminal/agentSign';
import type { TerminalSession } from '../features/terminal/session';
import { programSummaryText } from '../features/terminal/StatusBadge';
import { desktop } from '../lib/ipc';
import { agentStatusEvent, type AgentReport, type AgentState } from './agentRows';

/** When each tab entered the state it reports now. Kept per window, beside its sessions. */
const began = new WeakMap<object, { state: AgentState; since: number }>();

/** When `owner` entered `state`, which is now if it was in another one. */
function stateSince(owner: object, state: AgentState, now: number) {
  let start = began.get(owner);
  if (start?.state !== state) began.set(owner, (start = { state, since: now }));
  return start.since;
}

/** One tab's report and how to hear of its changes, whatever kind of tab it is. */
export type AgentSource = {
  key: string;
  read(): AgentReport | null;
  watch(changed: () => void): () => void;
};

/**
 * What a tab reports, the way its tab shows it: a key sign request before the program's own
 * state, and nothing unless connected. The branch is the tab's last Git result; nothing is asked.
 */
export function agentReportOf(session: TerminalSession, now = Date.now()): AgentReport | null {
  const { status, directory } = session.snapshot();
  const summary =
    status === 'connected'
      ? (signWaiting(session.agentSign.snapshot(), session.connectionId) ??
        session.programStatus.snapshot())
      : null;
  if (!summary) {
    began.delete(session);
    return null;
  }
  const view = gitStatusOf(session)?.scheduler.view(directory);
  return {
    name: session.profile.name,
    state: summary.state,
    since: stateSince(session, summary.state, now),
    git: view && 'repo' in view ? gitStatusText(view.repo) : '',
    detail: programSummaryText(summary),
  };
}

/** What a chat tab reports (AC.4): waiting for an answer, or working on a turn. */
export function chatReportOf(session: ChatSession, now = Date.now()): AgentReport | null {
  const summary = chatSummary(session.snapshot());
  if (!summary) {
    began.delete(session);
    return null;
  }
  return {
    name: chatName(session),
    state: summary.state,
    since: stateSince(session, summary.state, now),
    git: '',
    detail: programSummaryText(summary),
  };
}

/** Calls back whenever something a report is made of may have changed. */
export function watchAgentReport(session: TerminalSession, changed: () => void) {
  const stops = [
    session.subscribe(changed),
    session.programStatus.subscribe(changed),
    session.agentSign.subscribe(changed),
  ];
  const git = gitStatusOf(session);
  if (git) stops.push(git.subscribe(changed));
  return () => stops.forEach((stop) => stop());
}

/**
 * An independent window tells the main window what its tab reports, as plain display text. The
 * main window drops the row when this window is destroyed, so a lost last message does no harm.
 */
export function useAgentStatusReport(session: TerminalSession | null) {
  useEffect(() => {
    if (!session || !desktop) return;
    return reportToMain(
      agentStatusEvent,
      () => agentReportOf(session),
      (changed) => watchAgentReport(session, changed),
    );
  }, [session]);
}

/** The same for a chat in a window of its own (AC.4). */
export function useChatStatusReport(session: ChatSession | null) {
  useEffect(() => {
    if (!session || !desktop) return;
    return reportToMain(
      agentStatusEvent,
      () => chatReportOf(session),
      (changed) => session.subscribe(changed),
    );
  }, [session]);
}

/**
 * Sends `event` with the report whenever it changes, and nothing once stopped. The message is
 * `{ window, report }`, as `AgentStatusMessage` for the agent list.
 */
export function reportToMain<T>(
  event: string,
  read: () => T | null,
  watch: (changed: () => void) => () => void,
) {
  const window = getCurrentWindow().label;
  let last = '';
  const send = (report: T | null) => {
    const message = { window, report };
    const text = JSON.stringify(message);
    if (text === last) return;
    last = text;
    // Only what the main window lists misses this update; the tab itself is unaffected.
    emitTo('main', event, message).catch(() => {});
  };
  const stop = watch(() => send(read()));
  send(read());
  return () => {
    stop();
    send(null);
  };
}
