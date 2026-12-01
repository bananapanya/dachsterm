import { draftText, type AgentDraft } from '../../lib/agentDraft';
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
    title: `실패한 명령 · 종료 코드 ${exit}`,
    text: draftText([
      `터미널에서 이 명령이 종료 코드 ${exit}로 실패했습니다. 원인과 해결 방법을 알려 주세요.`,
      { label: '명령 줄', output: command },
      { label: '출력', output: output || '(출력 없음)' },
    ]),
  };
}

export function selectionDraft(selected: string): AgentDraft {
  return {
    title: '터미널 선택 영역',
    text: draftText(['터미널에서 선택한 내용입니다.', { label: '선택 영역', output: selected }]),
  };
}
