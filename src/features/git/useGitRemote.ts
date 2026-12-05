import { tr } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';
import { isMac } from '../../lib/platform';
import { localShell, type LocalShell } from '../../lib/shell';
import type { TerminalSession } from '../terminal/session';
import { localTargetOf } from '../terminal/sessionKind';
import { needsPublish, publishPlan, syncLine, type RemoteList } from './gitRemote';
import type { GitViewRepo } from './gitViewModel';
import { networkCommands, type GitDialogRequest } from './gitWrite';
import type { GitWrite } from './useGitWrite';

/**
 * The shell that reads a line typed in this tab. A server's login shell is unknown, so it gets
 * the quoting Bash, Zsh and fish read alike.
 */
export function lineShellOf(session: TerminalSession): LocalShell {
  const local = localTargetOf(session);
  return local ? localShell(local, isMac) : 'posix';
}

/** The Git view's push, sync and remote management (GV.7). */
export function useGitRemote({
  session,
  repo,
  write,
  ask,
}: {
  session: TerminalSession | undefined;
  repo: GitViewRepo | null;
  write: GitWrite;
  ask: (request: GitDialogRequest) => void;
}) {
  const shell = session ? lineShellOf(session) : 'posix';
  /** Plain push with an upstream. Without one, the branch is published to a remote. */
  const push = async () => {
    if (!repo?.branch || !needsPublish(repo) || !write.source)
      return void write.runInTerminal(networkCommands.push);
    let list: RemoteList;
    try {
      list = await call<RemoteList>('git_remote_list', { source: write.source, root: repo.root });
    } catch (e) {
      return write.note(errorText(e));
    }
    const plan = publishPlan(
      shell,
      repo.branch,
      list.remotes.map((remote) => remote.name),
    );
    if (plan.kind === 'publish') void write.runInTerminal(plan.command);
    else if (plan.kind === 'choose')
      ask({ kind: 'publish', branch: plan.branch, choices: plan.choices });
    else if (plan.kind === 'noRemote') ask({ kind: 'remotes', publish: plan.branch });
    else if (plan.kind === 'unsafe') write.note(tr('git.gitManage.cannotBeTypedSafely'));
  };
  return {
    push: () => void push(),
    sync: () => void write.runInTerminal(syncLine(shell)),
  };
}

export type GitRemote = ReturnType<typeof useGitRemote>;
