import { tr } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';
import { agentHookExample, tmuxSettingsExample } from './agentHooks';

/** Copy only. The app never writes a server's hook or tmux settings. */
export function AgentHookGuide({ notice }: { notice: (message: string) => void }) {
  const copy = (text: string) =>
    void call('clipboard_write_text', { text })
      .then(() => notice(tr('terminal.agentHookGuide.copied')))
      .catch((e) => notice(errorText(e)));
  return (
    <details className="agent-hook-guide">
      <summary>{tr('terminal.agentHookGuide.displayCliAgentStatusInside')}</summary>
      <p className="muted">{tr('terminal.agentHookGuide.theCliAgentInsideTmux')}</p>
      <p className="muted">{tr('terminal.agentHookGuide.subagentHooks')}</p>
      <pre tabIndex={0}>{agentHookExample}</pre>
      <button type="button" onClick={() => copy(agentHookExample)}>
        {tr('terminal.agentHookGuide.copyHookExample')}
      </button>
      <p className="muted">{tr('terminal.agentHookGuide.tmuxConfigurationForNewlineKey')}</p>
      <pre tabIndex={0}>{tmuxSettingsExample}</pre>
      <button type="button" onClick={() => copy(tmuxSettingsExample)}>
        {tr('terminal.agentHookGuide.copyTmuxConfiguration')}
      </button>
    </details>
  );
}
