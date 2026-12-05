import { useSyncExternalStore } from 'react';
import { useSignWaiting } from './agentSign';
import { paneAttention } from './attentionState';
import type { TerminalSession } from './session';
import { useProgramSummary } from './StatusBadge';
import './paneAttention.css';

/**
 * What the tab reports, as its badge shows it: a key sign request before the program's own state,
 * and nothing unless connected.
 */
export function useShownProgram(session: TerminalSession) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const summary = useProgramSummary(session.programStatus);
  const signing = useSignWaiting(session.agentSign, session.connectionId);
  return state.status === 'connected' ? (signing ?? summary) : null;
}

/**
 * Outlines the pane while its program waits for the user, has finished or failed. The badge's
 * words carry the meaning; the outline only tells the user which pane it is.
 */
export function PaneAttention({ session }: { session: TerminalSession }) {
  const shown = paneAttention(useShownProgram(session));
  return shown ? <div className="pane-attention" data-state={shown} aria-hidden="true" /> : null;
}
