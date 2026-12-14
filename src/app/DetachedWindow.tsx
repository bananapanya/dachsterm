import { useLocale } from '../lib/i18n';
import { tr } from '../lib/i18n';
import { InputScopeControl } from '../features/terminal/InputScope';
import { useInputScope } from '../features/terminal/useInputScope';
import { useFullscreen } from './useFullscreen';
import { closeWindow, closesTab } from './appShortcuts';
import { useEffect, useState } from 'react';
import { useTheme } from '../themes/useTheme';
import { call, errorText, type Profile } from '../lib/ipc';
import { TerminalSession } from '../features/terminal/session';
import { SessionTerminal } from './SessionTerminal';
import { FilePanel } from '../features/files/FilePanel';
import { Icon } from '../components/Icon';
import { ToolbarMenu } from '../components/ToolbarMenu';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';
import { AgentHookMachines } from '../features/agentMonitor/AgentHookMachines';
import { TerminalSettings } from '../features/terminal/TerminalSettings';
import { CommandPanel } from '../features/terminal/CommandPanel';
import { StatusBadge, useProgramSummary } from '../features/terminal/StatusBadge';
import { SubagentBadge, useSubagents } from '../features/terminal/SubagentBadge';
import { useSignWaiting } from '../features/terminal/agentSign';
import { useAgentStatusReport } from './agentStatus';
import type { WindowStart } from './lastWorkCapture';
import { useDetachedReport } from './useDetachedReport';
function DetachedProgramStatus({ session }: { session: TerminalSession }) {
  const summary = useProgramSummary(session.programStatus);
  const shown = useSignWaiting(session.agentSign, session.connectionId) ?? summary;
  const subagents = useSubagents(session.programStatus);
  return (
    <>
      {shown && <StatusBadge summary={shown} />}
      <SubagentBadge list={subagents} />
    </>
  );
}
export function DetachedWindow({ id }: { id: string }) {
  useLocale();
  const theme = useTheme();
  const [session, setSession] = useState<TerminalSession | null>(null);
  const [seed, setSeed] = useState<WindowStart>();
  const [error, setError] = useState('');
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { fullscreen, toggleFullscreen } = useFullscreen(setError);
  // One pane is never a group of its own, but a group that reaches it still shows and can stop.
  const input = useInputScope(session ? [session.connectionId] : []);
  useAgentStatusReport(session);
  useDetachedReport(session, id, seed);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.code === 'F11') {
        e.preventDefault();
        e.stopPropagation();
        void toggleFullscreen();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === 'KeyF') {
        e.preventDefault();
        e.stopPropagation();
        session?.view.set({ search: true });
      } else if (closesTab(e)) {
        // This window is its one tab.
        e.preventDefault();
        e.stopPropagation();
        closeWindow();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [toggleFullscreen, session]);
  const [showFiles, setShowFiles] = useState(true);
  const filesOpen = session?.kind === 'ssh' && showFiles;
  useEffect(() => {
    let disposed = false;
    let current: TerminalSession | undefined;
    type Info = { profile: Profile; cols: number; rows: number; restore?: WindowStart };
    void call<Info>('detached_info', { id })
      .then(async (info) => {
        if (disposed) return;
        current = new TerminalSession(info.profile, theme, () => {});
        await current.attach(id, info.cols, info.rows);
        if (disposed) return;
        setSeed(info.restore);
        setSession(current);
      })
      .catch((e) => setError(errorText(e)));
    return () => {
      disposed = true;
      current?.release();
    };
    // Theme changes are applied by TerminalPane without rebuilding the connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return (
    <div className={`app-shell ${fullscreen ? 'terminal-fullscreen' : ''}`}>
      <TitleBar
        title={session?.profile.name ?? tr('app.detachedWindow.terminalHandoffInProgress')}
        fail={setError}
      >
        {session && <DetachedProgramStatus session={session} />}
        <ToolbarMenu label={tr('app.detachedWindow.menu')}>
          {session?.kind === 'ssh' && (
            <button aria-pressed={filesOpen} onClick={() => setShowFiles((v) => !v)}>
              <Icon name="folder" size={16} />
              {tr('app.detachedWindow.remoteFiles')}
            </button>
          )}
          <button disabled={!session} onClick={() => session?.view.set({ search: true })}>
            {tr('app.detachedWindow.searchTerminal')}
          </button>
          <button disabled={!session} onClick={() => session?.view.set({ log: true })}>
            {tr('app.detachedWindow.sessionHistory')}
          </button>
          <button onClick={() => setCommandsOpen(true)}>{tr('app.detachedWindow.command')}</button>
          <button onClick={() => setSettingsOpen(true)}>
            {tr('app.detachedWindow.terminalSettings')}
          </button>
          <button onClick={() => void toggleFullscreen()}>
            {fullscreen
              ? tr('app.detachedWindow.exitFullscreen')
              : tr('app.detachedWindow.fullscreen')}
          </button>
        </ToolbarMenu>
        <small className="title-note">
          {tr('app.detachedWindow.independentWindowClosingThisWindow')}
        </small>
      </TitleBar>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <div className={`detached-grid ${filesOpen ? '' : 'files-hidden'}`}>
        {session && (
          <SessionTerminal
            session={session}
            active
            theme={theme}
            reconnect={() => setError(tr('app.detachedWindow.endTheConnectionAndReconnect'))}
          />
        )}
        {filesOpen && <FilePanel session={session} />}
      </div>
      <StatusBar
        session={session ?? undefined}
        sending={input.sending}
        input={<InputScopeControl input={input} />}
      />
      {settingsOpen && (
        <TerminalSettings close={() => setSettingsOpen(false)} agentHooks={<AgentHookMachines />} />
      )}
      {commandsOpen && (
        <CommandPanel
          sessions={session ? [session] : []}
          active={session?.tabId}
          close={() => setCommandsOpen(false)}
        />
      )}
    </div>
  );
}
