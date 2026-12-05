import { useState, type ReactNode } from 'react';
import { tr } from '../../lib/i18n';
import { call, desktop, errorText } from '../../lib/ipc';
import { isMac } from '../../lib/platform';
import { tmuxSettingsExample } from './agentHooks';

/** What `agent_hooks_launch` returns; only the two JSON forms are shown here. */
type Examples = { sh: string; powershell: string };

const pretty = (json: string) => JSON.stringify(JSON.parse(json), null, 2);

/**
 * The agent status hooks in the terminal settings: the machines that have them, which the app
 * passes in, and, folded, the same hooks to copy by hand and the tmux settings they need there.
 * The examples are the app's own hooks, so the app recognises them when it removes its hooks.
 */
export function AgentHookGuide({
  notice,
  machines,
}: {
  notice: (message: string) => void;
  machines?: ReactNode;
}) {
  const [examples, setExamples] = useState<Examples | null>(null);
  const copy = (text: string) =>
    void call('clipboard_write_text', { text })
      .then(() => notice(tr('terminal.agentHookGuide.copied')))
      .catch((e) => notice(errorText(e)));
  const load = () => {
    if (!desktop || examples) return;
    call<Examples>('agent_hooks_launch')
      .then(({ sh, powershell }) => setExamples({ sh: pretty(sh), powershell: pretty(powershell) }))
      .catch((e) => notice(errorText(e)));
  };
  // Claude Code on Windows runs a hook with Git Bash unless it names PowerShell, as these do.
  const forms = examples
    ? [
        { id: 'sh', label: tr('terminal.agentHookGuide.shExample'), text: examples.sh },
        {
          id: 'ps',
          label: tr('terminal.agentHookGuide.powershellExample'),
          text: examples.powershell,
        },
      ].filter((form) => form.id === 'sh' || !isMac)
    : [];
  return (
    <>
      {machines}
      <details className="agent-hook-guide" onToggle={(e) => e.currentTarget.open && load()}>
        <summary>{tr('terminal.agentHookGuide.examples')}</summary>
        <p className="muted">{tr('terminal.agentHookGuide.examplesIntro')}</p>
        {!desktop && <p className="muted">{tr('terminal.agentHookGuide.examplesInApp')}</p>}
        {forms.map(({ id, label, text }) => (
          <div key={id}>
            <p className="muted">{label}</p>
            <pre tabIndex={0}>{text}</pre>
            <button type="button" onClick={() => copy(text)}>
              {tr('terminal.agentHookGuide.copyExample', { form: label })}
            </button>
          </div>
        ))}
        <p className="muted">{tr('terminal.agentHookGuide.tmuxConfigurationForNewlineKey')}</p>
        <pre tabIndex={0}>{tmuxSettingsExample}</pre>
        <button type="button" onClick={() => copy(tmuxSettingsExample)}>
          {tr('terminal.agentHookGuide.copyTmuxConfiguration')}
        </button>
      </details>
    </>
  );
}
