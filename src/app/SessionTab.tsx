import { onLocaleChange, tr } from '../lib/i18n';
import { useEffect, useSyncExternalStore } from 'react';
import type { TerminalSession } from '../features/terminal/session';
import { programSummaryText, StatusBadge } from '../features/terminal/StatusBadge';
import { paneAttention } from '../features/terminal/attentionState';
import { useShownProgram } from '../features/terminal/PaneAttention';
import { SubagentBadge, subagentCountText, useSubagents } from '../features/terminal/SubagentBadge';
import { isRecording, useLogStatus } from '../features/terminal/logStatus';
import { capabilities } from '../features/terminal/sessionKind';
import { gitSentence, gitTooltip } from '../features/git/gitStatus';
import { gitStatusOf, useGitStatus } from '../features/git/useGitStatus';
import { agentFolderOf, folderName } from './agentTabFolder';
import { tabKey } from './workspaceLayout';

/** A shape with the word, so a state never depends on color alone. Connected is the quiet dot. */
function buildLabels(): Record<string, [string, string]> {
  return {
    connecting: ['◌', tr('app.sessionTab.connecting')],
    authenticating: ['◌', tr('app.sessionTab.authenticating')],
    trust: ['◌', tr('app.sessionTab.keyVerification')],
    connected: ['', tr('app.sessionTab.connected')],
    closed: ['■', tr('app.sessionTab.disconnect')],
    error: ['▲', tr('app.sessionTab.error')],
  };
}
let labels = buildLabels();
onLocaleChange(() => {
  labels = buildLabels();
});
/** After the name, so a screen reader hears "server, connected" as before. */
function ConnectionMark({ status }: { status: string }) {
  const [shape, label] = labels[status] ?? ['◌', status];
  if (!shape) return <span className="sr-only">{label}</span>;
  return (
    <small className={`tab-state ${status}`}>
      {shape} {label}
    </small>
  );
}

export function SessionTab({
  session,
  active,
  select,
  close,
}: {
  session: TerminalSession;
  active: boolean;
  select: () => void;
  close: () => void;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const subagents = useSubagents(session.programStatus);
  const log = useLogStatus(capabilities(session).log ? session.connectionId : null);
  // Opening the tab counts as seeing a result, whichever way the user got here. A result arriving
  // on the open tab stays until the user acts, since they may be looking at another window.
  useEffect(() => {
    if (active) session.programStatus.acknowledge();
  }, [active, session]);
  const git = useGitStatus(session);
  const gitView = git?.view;
  const repo = gitView && 'repo' in gitView ? gitView.repo : null;
  useEffect(() => {
    if (active) gitStatusOf(session)?.request('activate');
  }, [active, session]);
  const program = useShownProgram(session);
  // The open tab's pane carries the outline; a tab out of sight colors its name instead.
  const attention = active ? null : paneAttention(program);
  // A tab opened for an agent is named by the folder it works in, with the place in the tooltip.
  const folder = agentFolderOf(session);
  const name = folder ? folderName(folder) : session.profile.name;
  const place = folder ? `${session.profile.name} · ${folder}` : session.profile.name;
  // The branch shows in the status bar; the tab carries it only for its name and tooltip.
  const label = [
    name,
    program && programSummaryText(program),
    subagentCountText(subagents),
    repo && gitSentence(repo),
  ].filter(Boolean);
  return (
    <div
      className={`session-tab ${active ? 'selected' : ''} ${attention ? `attention-${attention}` : ''}`}
      data-tab-key={tabKey({ kind: 'session', tabId: session.tabId })}
    >
      <button
        role="tab"
        aria-selected={active}
        aria-label={label.length > 1 ? label.join(' ') : undefined}
        title={repo ? [folder && place, gitTooltip(repo)].filter(Boolean).join('\n') : place}
        onClick={select}
      >
        {!program && state.status === 'connected' && (
          <span className="tab-dot" aria-hidden="true" />
        )}
        <span className="workspace-tab-title terminal-tab-name">{name}</span>
        {program ? <StatusBadge summary={program} /> : <ConnectionMark status={state.status} />}
        {state.status === 'connected' && <SubagentBadge list={subagents} />}
        {isRecording(log) && (
          <small className="tab-rec" title={tr('app.sessionTab.sessionLogging')}>
            REC
          </small>
        )}
      </button>
      <button
        className="workspace-tab-close"
        aria-label={tr('app.sessionTab.tabClose', { name })}
        // Focusing the group would mark a result seen and drop its badge, moving this button
        // away before the click ends.
        onPointerDown={(e) => e.stopPropagation()}
        onClick={close}
      >
        ×
      </button>
    </div>
  );
}
