import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import type { Profile, TerminalLaunch } from '../../lib/ipc';
import { startsClaude } from '../../lib/agentLine';
import { startLine } from '../../lib/shell';
import { channelChosen, isAgentCommand, rememberChannel } from './agentHere';
import { dangerWarning, isDangerousCommand } from './agentOptions';
import { folderProblem, nameProblem, needsName, presetCommand, readAgentPresets } from './presets';
import './agents.css';

/**
 * The last step before an agent starts: the folder, the preset and the exact text that will run.
 * Nothing reaches the server until the user presses Start, and the text runs only once.
 */
export function AgentLaunchDialog({
  profile,
  folder: fixedFolder,
  start,
  close,
}: {
  profile: Profile;
  /** A folder picked in the file tree. Without one the user may type a folder. */
  folder?: string;
  /** `channel`: its agent joins the agent channel (AW.10). */
  start: (launch: TerminalLaunch, channel: boolean) => void;
  close: () => void;
}) {
  const [presets] = useState(readAgentPresets);
  const [index, setIndex] = useState(0);
  const [name, setName] = useState('');
  const [typedFolder, setTypedFolder] = useState('');
  const preset = presets[index] ?? presets[0];
  const folder = (fixedFolder ?? typedFolder).trim();
  const command = presetCommand(preset, name);
  // A picked folder's name comes from the server. Control characters in it would edit the line
  // at the prompt, where quoting no longer helps.
  const folderError = folderProblem(folder);
  const launch = command && !folderError ? { folder, command } : null;
  const tmux = profile.tmuxSession;
  const danger = isDangerousCommand(preset.command);
  // Only `claude` and `codex` join the channel; a tmux session outlives its place in it.
  const first = /^\S+/.exec(preset.command)?.[0];
  const program = isAgentCommand(first) ? first : null;
  const [joining, setJoining] = useState<Partial<Record<string, boolean>>>({});
  const joins = !!program && !tmux && (joining[program] ?? channelChosen(program));
  return (
    <Dialog
      title={tr('agents.agentLaunchDialog.agentStart')}
      description={tr('agents.agentLaunchDialog.startInANewTab', { name: profile.name })}
      close={close}
    >
      <form
        className="agent-launch"
        onSubmit={(e) => {
          e.preventDefault();
          if (!launch) return;
          if (program && !tmux) rememberChannel(program, joins);
          start(launch, joins);
        }}
      >
        {fixedFolder !== undefined ? (
          <div className="agent-launch-folder">
            <span>{tr('common.folder')}</span>
            <code>{fixedFolder}</code>
            {folderError && <span className="field-help agent-launch-error">{folderError}</span>}
          </div>
        ) : (
          <label>
            {tr('common.folder')}
            <input
              value={typedFolder}
              placeholder={tr('agents.agentLaunchDialog.clearToUseLoginFolder')}
              spellCheck={false}
              maxLength={4096}
              aria-invalid={!!folderError}
              onChange={(e) => setTypedFolder(e.target.value)}
            />
            {folderError && <span className="field-help agent-launch-error">{folderError}</span>}
          </label>
        )}
        <label>
          {tr('agents.agentLaunchDialog.preset')}
          <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
            {presets.map((p, i) => (
              <option key={i} value={i}>
                {isDangerousCommand(p.command)
                  ? tr('agents.agentLaunchDialog.dangerous', { name: p.name })
                  : p.name}
              </option>
            ))}
          </select>
        </label>
        {needsName(preset) && (
          <label>
            {tr('common.name')}
            <input
              value={name}
              autoFocus
              spellCheck={false}
              maxLength={64}
              placeholder={tr('agents.agentLaunchDialog.exampleFixLogin')}
              aria-invalid={!!name && !!nameProblem(name)}
              onChange={(e) => setName(e.target.value.trim())}
            />
            <span className={`field-help${name && nameProblem(name) ? ' agent-launch-error' : ''}`}>
              {(name && nameProblem(name)) ||
                tr('agents.agentLaunchDialog.insertsIntoThePositionOf')}
            </span>
          </label>
        )}
        <div className={`agent-launch-command${danger ? ' danger' : ''}`}>
          <span id="agent-launch-command">
            {tmux
              ? tr('agents.agentLaunchDialog.commandToExecute')
              : tr('agents.agentLaunchDialog.inputLine')}
          </span>
          <pre aria-labelledby="agent-launch-command">
            {launch ? (tmux ? launch.command : startLine(launch)) : preset.command}
          </pre>
          {danger && (
            <span role="alert" className="field-help agent-launch-error">
              {dangerWarning}
            </span>
          )}
        </div>
        {startsClaude(preset.command) && (
          <p className="field-help">{tr('agents.agentHere.statusHooksNote')}</p>
        )}
        {program && (
          <>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={joins}
                disabled={!!tmux}
                onChange={(e) => setJoining({ ...joining, [program]: e.target.checked })}
              />
              {tr('agents.agentHere.joinChannel')}
            </label>
            {(joins || tmux) && (
              <p className="field-help">
                {tmux ? tr('agents.agentHere.channelTmux') : tr('agents.agentHere.channelNote')}
              </p>
            )}
          </>
        )}
        <p className="field-help">
          {richText('agents.agentLaunchDialog.reconnectingWillNotRestartThe', {
            value1: tmux
              ? tr('agents.agentLaunchDialog.executesOnlyWhenCreatingA', {
                  tmux,
                  value2: folder ? tr('agents.agentLaunchDialog.fromThisFolder') : '',
                })
              : tr('agents.agentLaunchDialog.enterOnceWhenTheShell'),
          })}
        </p>
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button className="primary" disabled={!launch}>
            {tr('common.start')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Shown when a plain shell never showed its prompt, so the user can run the line themselves. */
export function AgentNotTypedDialog({
  sessionName,
  line,
  copy,
  close,
}: {
  sessionName: string;
  line: string;
  copy: () => void;
  close: () => void;
}) {
  return (
    <Dialog
      title={tr('agents.agentLaunchDialog.noCommandEntered')}
      description={sessionName}
      size="small"
      close={close}
    >
      <p>{tr('agents.agentLaunchDialog.couldNotFindAShell')}</p>
      <pre className="agent-launch-line">{line}</pre>
      <div className="form-actions">
        <button type="button" onClick={close}>
          {tr('common.close')}
        </button>
        <button
          type="button"
          className="primary"
          autoFocus
          onClick={() => {
            copy();
            close();
          }}
        >
          {tr('common.copy')}
        </button>
      </div>
    </Dialog>
  );
}
