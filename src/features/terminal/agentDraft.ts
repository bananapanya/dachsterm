import { draftText, type AgentDraft } from '../../lib/agentDraft';
import { tr } from '../../lib/i18n';
import type { HandoffOf } from '../../lib/handoff';
import { folderProblem } from '../../lib/shell';
import type { FailedCommand } from './commandMarks';
import type { TerminalSession } from './session';

type Tab = Pick<TerminalSession, 'kind' | 'localTarget' | 'profile' | 'snapshot'>;

/** Whether a tab can hand drafts to a chat: an SSH tab, or a shell on this PC. */
export const asksAgent = (tab: Pick<Tab, 'kind' | 'localTarget'>) =>
  tab.kind === 'ssh' || (tab.kind === 'local' && tab.localTarget?.kind === 'shell');

/**
 * Hands a draft to an agent chat where this tab is: its server, or this PC for a local shell. Null
 * where no chat can open: a pod shell, Telnet, a serial line, FTP or WSL.
 */
export function askFromTab(tab: Tab, draft: AgentDraft): HandoffOf<'askAgent'> | null {
  if (!asksAgent(tab)) return null;
  const at = tab.snapshot().directory ?? '';
  if (tab.kind === 'local')
    return { kind: 'askAgent', place: { kind: 'local' }, folder: at || undefined, draft };
  const folder = at && !folderProblem(at) ? at : undefined;
  return { kind: 'askAgent', place: { kind: 'ssh', profileId: tab.profile.id }, folder, draft };
}

export function failedCommandDraft({ command, exit, output }: FailedCommand): AgentDraft {
  return {
    title: tr('terminal.failedCommandMarks.failedCommandExitCode', { exit }),
    text: draftText([
      tr('terminal.agentDraft.failedAsk', { exit }),
      { label: tr('terminal.agentDraft.commandLine'), output: command },
      {
        label: tr('terminal.agentDraft.output'),
        output: output || tr('terminal.agentDraft.noOutput'),
      },
    ]),
  };
}

export function selectionDraft(selected: string): AgentDraft {
  return {
    title: tr('terminal.agentDraft.selectionTitle'),
    text: draftText([
      tr('terminal.agentDraft.selectionIntro'),
      { label: tr('terminal.agentDraft.selection'), output: selected },
    ]),
  };
}
