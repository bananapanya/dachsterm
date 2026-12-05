import type { MenuItem } from '../../components/ContextMenu';
import { resumeLine, type AgentProgram } from '../../lib/agentResume';
import { tr } from '../../lib/i18n';
import type { EndedView, SessionView } from './types';

/** What the rest of the app offers for a session, by the machine it runs on. */
export type SessionLinks = {
  /** Brings the tab of the machine to the front, or null when no tab shows it. */
  tabOf(machine: string): (() => void) | null;
  /** Opens a new terminal in `folder` on the machine, or null when no tab can open one there. */
  terminalAt(machine: string, folder: string): (() => void) | null;
  /**
   * Opens a new terminal on the machine in `folder` and types `line` at its first prompt, or null
   * when no tab can be opened there. A failure that shows only later rejects with its reason.
   */
  resumeAt(machine: string, folder: string, line: string): (() => Promise<void>) | null;
  /**
   * Opens the change review of the session's folder on its machine, scoped to what the session
   * changed (AW.5), or null when nothing there can read it (a server without a connected tab).
   */
  reviewAt(session: ReviewedSession): (() => Promise<void>) | null;
};
/** What a review needs of a running session. */
export type ReviewedSession = {
  machine: string;
  program: AgentProgram;
  sessionId: string;
  name: string;
  cwd: string;
};

/** A session's right-click menu. Nothing in it acts on the session itself: the monitor only reads. */
export function sessionMenu(
  session: SessionView,
  links: SessionLinks,
  copy: (text: string) => void,
  fail: (failure: unknown) => void = () => {},
): MenuItem[] {
  const items: MenuItem[] = [];
  const tab = links.tabOf(session.machine);
  if (tab) items.push({ label: tr('agentMonitor.menuGoToTab'), run: tab });
  const { cwd, machine, program, sessionId, name } = session;
  const terminal = cwd ? links.terminalAt(machine, cwd) : null;
  if (terminal) items.push({ label: tr('agentMonitor.menuTerminalHere'), run: terminal });
  const review = cwd && links.reviewAt({ machine, program, sessionId, name, cwd });
  if (cwd)
    items.push(
      review
        ? { label: tr('agentMonitor.menuReview'), run: () => void review().catch(fail) }
        : {
            label: tr('agentMonitor.menuReview'),
            disabled: true,
            hint: tr('agentMonitor.menuReviewNoTab'),
            run: () => {},
          },
    );
  if (cwd)
    items.push({
      label: tr('agentMonitor.menuCopyFolder'),
      separated: items.length > 0,
      run: () => copy(cwd),
    });
  items.push({ label: tr('agentMonitor.menuCopySession'), run: () => copy(session.sessionId) });
  return items;
}

/**
 * An ended session's right-click menu: continue it in its own folder on its machine. A session
 * running again has its tab instead, and one whose folder is gone says so, as continuing it
 * elsewhere would start in another folder. `running` is the same session among the running ones.
 */
export function endedMenu(
  ended: EndedView,
  running: SessionView | undefined,
  links: SessionLinks,
  copy: (text: string) => void,
  fail: (failure: unknown) => void,
): MenuItem[] {
  const unavailable = (hint: string): MenuItem => ({
    label: tr('agentMonitor.menuResume'),
    disabled: true,
    hint,
    run: () => {},
  });
  let first: MenuItem;
  if (running) {
    const tab = links.tabOf(running.machine);
    first = tab
      ? { label: tr('agentMonitor.menuGoToTab'), run: tab }
      : unavailable(tr('agentMonitor.menuResumeRunning'));
  } else if (ended.folderExists === false) {
    first = unavailable(tr('agentMonitor.menuResumeFolderGone', { folder: ended.cwd }));
  } else {
    const line = resumeLine(ended.program, ended.sessionId);
    const resume = line && links.resumeAt(ended.machine, ended.cwd, line);
    first = resume
      ? { label: tr('agentMonitor.menuResume'), run: () => void resume().catch(fail) }
      : unavailable(tr('agentMonitor.menuResumeNoTab'));
  }
  return [
    first,
    { label: tr('agentMonitor.menuCopyFolder'), separated: true, run: () => copy(ended.cwd) },
    { label: tr('agentMonitor.menuCopySession'), run: () => copy(ended.sessionId) },
  ];
}
