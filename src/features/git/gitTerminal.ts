import { tr } from '../../lib/i18n';
import type { TerminalSession } from '../terminal/session';
import {
  shellFacts,
  shellReadiness,
  type ShellFacts,
  type TerminalReadiness,
} from '../terminal/shellReadiness';
import { gitPath, inside } from './gitStatus';

export { typeInTerminal, type TerminalReadiness } from '../terminal/shellReadiness';

export type TerminalFacts = ShellFacts & {
  /** The folder the shell is in, when anything reports it. */
  directory?: string | null;
  root: string;
};

/** A Git command also needs the shell to be in the repository. */
export function terminalReadiness(facts: TerminalFacts): TerminalReadiness {
  if (!facts.connected)
    return { state: 'blocked', text: tr('git.gitTerminal.terminalIsNotConnected') };
  if (!facts.directory)
    return { state: 'blocked', text: tr('git.gitTerminal.cannotDetermineCurrentTerminalFolder') };
  if (!inside(gitPath(facts.directory), gitPath(facts.root)))
    return {
      state: 'blocked',
      text: tr('git.gitTerminal.terminalIsNotInThis'),
    };
  return shellReadiness(facts);
}

/** The facts of a live tab. A tmux tab asks tmux for its folder first, since it is not reported. */
export async function readinessOf(session: TerminalSession, root: string) {
  if (session.profile.tmuxSession) await session.syncTmuxDirectory();
  return terminalReadiness({
    ...shellFacts(session),
    directory: session.snapshot().directory,
    root,
  });
}
