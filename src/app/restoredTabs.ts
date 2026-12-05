import type { TerminalSession } from '../features/terminal/session';
import type { AgentRun } from '../lib/agentResume';
import type { WindowBounds } from './workspaceSnapshot';

/**
 * What a restored tab was saved with, kept until the tab knows it again itself (AW.12). A tab that
 * has not connected yet knows no folder, and its agent is not running until its line is typed; the
 * last work must not lose either meanwhile. A tab bound for a window of its own goes there once
 * connected, and until then is kept as that window.
 */
export type RestoredTab = {
  folder?: string;
  agent?: AgentRun;
  /** Set for a tab restored into an independent window; null when its place is not known. */
  window?: WindowBounds | null;
};

const restored = new WeakMap<TerminalSession, RestoredTab>();

export const restoredTab = (session: TerminalSession) => restored.get(session);

export function rememberRestored(session: TerminalSession, tab: RestoredTab) {
  restored.set(session, tab);
}

/** Drops what a restored tab was saved with, as far as the tab now knows it itself. */
export function settleRestored(session: TerminalSession, part: keyof RestoredTab) {
  const tab = restored.get(session);
  if (!tab) return;
  const rest = { ...tab };
  delete rest[part];
  if (Object.keys(rest).length) restored.set(session, rest);
  else restored.delete(session);
}
