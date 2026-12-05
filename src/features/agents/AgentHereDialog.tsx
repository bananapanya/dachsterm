import { useState } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { tr } from '../../lib/i18n';
import { startLine } from '../../lib/shell';
import { buildAgentCommand, dangerWarning, isDangerousCommand } from './agentOptions';
import {
  lastChoice,
  modesOf,
  rememberChoice,
  startFolderProblem,
  startsOf,
  type AgentCommand,
} from './agentHere';
import './agents.css';

const agentNames: Record<AgentCommand, string> = { claude: 'Claude Code', codex: 'Codex' };

/**
 * Starting Claude Code or Codex from a tab, in the folder its shell is in now. The mode and start
 * way are the ones last used with that agent, so a usual start is one Enter.
 */
export function AgentHereDialog({
  agent,
  sessionName,
  remote,
  folder: knownFolder,
  start,
  close,
}: {
  agent: AgentCommand;
  sessionName: string;
  /** A server shell, where the folder is typed after `cd`; otherwise one of this PC's shells. */
  remote: boolean;
  /** The tab's folder, or nothing while its shell has not reported one. */
  folder?: string;
  start: (command: string, folder: string) => void;
  close: () => void;
}) {
  const [choice, setChoice] = useState(() => lastChoice(agent));
  const [typed, setTyped] = useState(knownFolder ?? '');
  const folder = typed.trim();
  const problem = startFolderProblem(remote, folder);
  const command = buildAgentCommand(choice);
  const danger = isDangerousCommand(command);
  return (
    <Dialog
      title={tr('agents.agentHere.title', { agent: agentNames[agent] })}
      description={sessionName}
      close={close}
    >
      <form
        className="agent-launch"
        onSubmit={(e) => {
          e.preventDefault();
          if (problem) return;
          rememberChoice(choice);
          start(command, folder);
        }}
      >
        <label>
          {tr('common.folder')}
          <input
            value={typed}
            placeholder={
              remote
                ? tr('agents.agentLaunchDialog.clearToUseLoginFolder')
                : tr('agents.agentHere.clearToUseHomeFolder')
            }
            spellCheck={false}
            maxLength={4096}
            aria-invalid={!!problem}
            onChange={(e) => setTyped(e.target.value)}
          />
          {problem && <span className="field-help agent-launch-error">{problem}</span>}
        </label>
        <label>
          {tr('agents.agentPresetSettings.mode')}
          <select
            value={choice.mode}
            onChange={(e) => setChoice({ ...choice, mode: e.target.value })}
          >
            {modesOf(agent).map((mode) => (
              <option key={mode.id} value={mode.id}>
                {mode.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('agents.agentPresetSettings.startMethod')}
          <select
            value={choice.start}
            onChange={(e) => setChoice({ ...choice, start: e.target.value })}
          >
            {startsOf(agent).map((way) => (
              <option key={way.id} value={way.id}>
                {way.label}
              </option>
            ))}
          </select>
        </label>
        <div className={`agent-launch-command${danger ? ' danger' : ''}`}>
          <span id="agent-here-command">{tr('agents.agentLaunchDialog.inputLine')}</span>
          <pre aria-labelledby="agent-here-command">
            {remote ? startLine({ folder, command }) : command}
          </pre>
          {danger && (
            <span role="alert" className="field-help agent-launch-error">
              {dangerWarning}
            </span>
          )}
        </div>
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button
            className="primary"
            // Without a folder yet, the folder field takes the focus.
            ref={knownFolder ? defaultChoice : undefined}
            disabled={!!problem}
          >
            {tr('common.start')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
