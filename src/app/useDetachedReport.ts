import { useEffect } from 'react';
import { commandMarksOf } from '../features/terminal/commandMarks';
import type { TerminalSession } from '../features/terminal/session';
import { call } from '../lib/ipc';
import type { WindowStart } from './lastWorkCapture';
import { folderOf } from './workspaceSnapshot';

const reportMs = 1000;
const recheckMs = 5000;

/**
 * Tells the backend what this window's tab would open with again, for the main window's last work
 * (AW.12): its folder and its agent. Until the tab knows them itself, what it had in the main window
 * stands in; the agent only until a prompt shows the shell is back, as when the user quits it.
 */
export function useDetachedReport(
  session: TerminalSession | null,
  id: string,
  seed: WindowStart | undefined,
) {
  useEffect(() => {
    if (!session) return;
    let fallback = seed;
    let sent = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      timer = undefined;
      const folder = folderOf(session) ?? fallback?.folder;
      const agent = session.programStatus.agentRun() ?? fallback?.agent;
      const report = { ...(folder ? { folder } : {}), ...(agent ? { agent } : {}) };
      const text = JSON.stringify(report);
      if (text === sent) return;
      sent = text;
      // A report that did not arrive is sent again with the next change.
      void call('detached_report', { id, report }).catch(() => (sent = ''));
    };
    const changed = () => {
      timer ??= setTimeout(send, reportMs);
    };
    const stops = [
      session.subscribe(changed),
      session.programStatus.subscribe(changed),
      commandMarksOf(session.terminal)?.onPrompt((replaying) => {
        if (replaying) return;
        fallback = fallback?.folder ? { folder: fallback.folder } : undefined;
        changed();
      }),
    ];
    const recheck = setInterval(changed, recheckMs);
    changed();
    return () => {
      stops.forEach((stop) => stop?.());
      clearInterval(recheck);
      clearTimeout(timer);
    };
  }, [session, id, seed]);
}
