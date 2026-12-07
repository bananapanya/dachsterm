import { richText, tr } from '../lib/i18n';
import { useTranslation } from '../lib/i18n';
import { useSyncExternalStore, type ReactNode } from 'react';
import { AppResources, TabResources } from '../features/monitoring/AppResources';
import { MonitorBar } from '../features/monitoring/MonitorBar';
import { ProgramGuide } from '../features/terminal/CommandGuide';
import { isRecording, useLogStatus } from '../features/terminal/logStatus';
import type { TerminalSession } from '../features/terminal/session';
import { capabilities } from '../features/terminal/sessionKind';
import { serialLabel } from '../features/sessions/protocol';
import { userAtHost } from '../lib/ipc';
import { ActivityList } from './ActivityList';
import { AgentBoard } from './AgentBoard';
import { GitStatusItem } from './GitStatusItem';
import type { AgentBoardState } from './useAgentBoard';
import './statusBar.css';

function where(session: TerminalSession) {
  const { profile } = session;
  switch (session.kind) {
    case 'local':
      return session.localTarget?.kind === 'wsl' ? 'WSL' : tr('app.statusBar.localShell');
    case 'pod':
      return profile.host;
    case 'serial':
      return tr('app.statusBar.serial', { host: profile.host, value2: serialLabel(profile) });
    case 'telnet':
      return tr('app.statusBar.telnetNoEncryption', { host: profile.host, port: profile.port });
    case 'ftp':
      return `${profile.protocol === 'ftp' ? tr('app.statusBar.ftpNoTls') : tr('app.statusBar.ftpsTlsCertificateVerification')} · ${profile.username}@${profile.host}:${profile.port}`;
    default:
      return `${userAtHost(profile)}:${profile.port}`;
  }
}

function Target({ session }: { session: TerminalSession }) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const t = useTranslation();
  const detail = t.render(state.message);
  const { profile } = session;
  const place = where(session);
  // A ready message only repeats the name and address beside it; other states still show.
  const ready =
    state.status === 'connected' &&
    (session.kind === 'local' ||
      (typeof state.message === 'object' && state.message.key === 'ssh.connected'));
  const message = ready ? '' : detail;
  return (
    <span className="status-target" title={detail}>
      <span
        className={`status-dot ${state.status === 'connected' ? 'online' : state.status}`}
        aria-hidden="true"
      />
      <strong>{profile.name}</strong>
      {place && <span>{place}</span>}
      {message && <span className="status-message">{message}</span>}
      {capabilities(session).terminal && (
        <span className="status-tag">{profile.encoding?.toUpperCase() ?? 'UTF-8'}</span>
      )}
      {state.highlightPaused && (
        <span className="status-tag" title={tr('app.statusBar.outputIsFastHighlightRules')}>
          {tr('app.statusBar.highlightPausedTemporarily')}
        </span>
      )}
      {profile.tmuxSession && (
        <span className="status-tag" title={tr('app.statusBar.serverTmuxSessionsRemainActive')}>
          tmux {profile.tmuxSession}
        </span>
      )}
    </span>
  );
}

function Recording({ session }: { session: TerminalSession }) {
  const status = useLogStatus(session.connectionId);
  if (status.state === 'error')
    return (
      <span className="status-alert" role="alert">
        {richText('app.statusBar.pauseRecording', { message: status.message })}
      </span>
    );
  if (!isRecording(status)) return null;
  return (
    <span className="status-rec" title={status.path}>
      REC{status.state === 'paused' ? tr('app.statusBar.paused') : ''}
    </span>
  );
}

/**
 * The one line under the workspace. It shows the focused pane only and is always there, so a
 * change in what it shows never resizes a terminal.
 */
export function StatusBar({
  session,
  file,
  game,
  input,
  sending,
  agents,
  showGit,
}: {
  session?: TerminalSession;
  /** The focused file tab's encoding, line ending, indentation and language. */
  file?: ReactNode;
  /** The title of the focused game, when a game has the focus. */
  game?: string;
  /** Input scope controls, shown only while several panes are on screen. */
  input?: ReactNode;
  /** Typing reaches several panes, which the whole bar warns about. */
  sending?: boolean;
  /** Every tab's program state. Only the main window gathers them, and its activity list. */
  agents?: AgentBoardState;
  /** Opens the sidebar's Git view. A detached window has none. */
  showGit?: () => void;
}) {
  const t = useTranslation();
  const can = session && capabilities(session);
  return (
    <footer
      className={`status-bar ${sending ? 'input-sending' : ''}`}
      aria-label={tr('app.statusBar.jobStatus')}
    >
      <div className="status-left">
        {game ? (
          <span>{richText('app.statusBar.localShell2', { game })}</span>
        ) : session ? (
          <>
            <Target key={session.connectionId} session={session} />
            <TabResources session={session} />
            <GitStatusItem session={session} showGit={showGit} />
          </>
        ) : (
          <span>
            <span className="status-dot" aria-hidden="true" />
            {t('ssh.none')}
          </span>
        )}
      </div>
      <div className="status-center">
        {session && can?.guide && <ProgramGuide key={session.tabId} session={session} />}
      </div>
      <div className="status-right">
        {file}
        {agents && <ActivityList />}
        {agents && <AgentBoard board={agents} />}
        {session && can?.log && <Recording key={`log-${session.connectionId}`} session={session} />}
        {input}
        {session && can?.monitor && <MonitorBar key={session.connectionId} session={session} />}
        {agents && <AppResources />}
      </div>
    </footer>
  );
}
