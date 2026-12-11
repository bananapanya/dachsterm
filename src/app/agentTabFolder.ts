import type { TerminalSession } from '../features/terminal/session';
import { agentStartOf } from './agentRestore';
import type { Opening } from './tabOpening';

/**
 * The folder the app started a tab's agent in, which names the tab. The shell's own report of its
 * folder only comes at a prompt, and an SSH tab types `cd … && claude` at its first, so while the
 * agent runs that report still names the home folder.
 */
const folders = new WeakMap<TerminalSession, string>();

/** Keeps the folder of a tab opened to start Claude Code or Codex. A local shell starts in it. */
export function noteAgentFolder(session: TerminalSession, at: Opening) {
  const command = at.launch?.command;
  const folder = at.launch?.folder || at.folder;
  if (command && folder && agentStartOf(command)) folders.set(session, folder);
}

export const agentFolderOf = (session: TerminalSession) => folders.get(session);

/** A folder's last part, such as `app` for `/srv/app/`; a root such as `/` or `C:\` stays whole. */
export function folderName(path: string) {
  return (
    path
      .split(/[\\/]+/)
      .filter(Boolean)
      .pop() ?? path
  );
}
