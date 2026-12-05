import { useState } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { tr } from '../../lib/i18n';
import { startsClaude } from '../../lib/agentLine';
import { startLine } from '../../lib/shell';
import {
  buildAgentCommand,
  dangerWarning,
  isDangerousCommand,
  type AgentChoice,
} from './agentOptions';
import {
  defaultFavoriteName,
  favoriteNameProblem,
  lastChoice,
  MAX_FAVORITE_NAME,
  modesOf,
  rememberChoice,
  startFolderProblem,
  startsOf,
  type AgentCommand,
} from './agentHere';
import './agents.css';

export const agentNames: Record<AgentCommand, string> = { claude: 'Claude Code', codex: 'Codex' };

const withoutChannel = ({ program, mode, start }: AgentChoice): AgentChoice => ({
  program,
  mode,
  start,
});

/** What the dialog ends with: the line to run, and the favorite to keep when one was asked for. */
export type AgentHereResult = {
  command: string;
  folder: string;
  choice: AgentChoice;
  /** The favorite's name, or null when none is kept. */
  favorite: string | null;
};

/**
 * Starting Claude Code or Codex from a tab, in the folder its shell is in now. The mode and start
 * way are the ones last used with that agent, so a usual start is one Enter. The start can also be
 * kept as a folder favorite; `edit` changes such a favorite without starting anything.
 */
export function AgentHereDialog({
  agent,
  sessionName,
  remote,
  folder: knownFolder,
  favorite,
  channelBlocked,
  start,
  close,
}: {
  agent: AgentCommand;
  sessionName: string;
  /** A server shell, where the folder is typed after `cd`; otherwise one of this PC's shells. */
  remote: boolean;
  /** The tab's folder, or nothing while its shell has not reported one. */
  folder?: string;
  /** Offers to keep the start as a favorite, or edits a kept one; none where none can be kept. */
  favorite?: { kind: 'offer' } | { kind: 'edit'; name: string; choice: AgentChoice };
  /** Why this tab's agent cannot join the agent channel, which then stays off. */
  channelBlocked?: string;
  /** Returns why it could not be done, which the dialog then shows and stays open. */
  start: (result: AgentHereResult) => string | void;
  close: () => void;
}) {
  const editing = favorite?.kind === 'edit' ? favorite : null;
  const [choice, setChoice] = useState(() => editing?.choice ?? lastChoice(agent));
  const [typed, setTyped] = useState(knownFolder ?? '');
  const [keep, setKeep] = useState(!!editing);
  const [name, setName] = useState(editing?.name ?? '');
  const [failed, setFailed] = useState<string | null>(null);
  const folder = typed.trim();
  const keptName = name.trim() || defaultFavoriteName(folder, sessionName);
  const problem = startFolderProblem(remote, folder);
  const nameProblem =
    keep && favoriteNameProblem(keptName) ? tr('agents.agentHere.checkName') : null;
  const command = buildAgentCommand(choice);
  const joins = !!choice.channel && !channelBlocked;
  const danger = isDangerousCommand(command);
  return (
    <Dialog
      title={
        editing
          ? tr('agents.agentHere.editTitle', { agent: agentNames[agent] })
          : tr('agents.agentHere.title', { agent: agentNames[agent] })
      }
      description={sessionName}
      close={close}
    >
      <form
        className="agent-launch"
        onSubmit={(e) => {
          e.preventDefault();
          if (problem || nameProblem) return;
          if (!editing) rememberChoice(choice);
          const chosen = joins ? choice : withoutChannel(choice);
          setFailed(
            start({ command, folder, choice: chosen, favorite: keep ? keptName : null }) || null,
          );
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
        {startsClaude(command) && (
          <p className="field-help">{tr('agents.agentHere.statusHooksNote')}</p>
        )}
        <label className="checkbox">
          <input
            type="checkbox"
            checked={joins}
            disabled={!!channelBlocked}
            onChange={(e) =>
              setChoice(e.target.checked ? { ...choice, channel: true } : withoutChannel(choice))
            }
          />
          {tr('agents.agentHere.joinChannel')}
        </label>
        {(joins || channelBlocked) && (
          <p className="field-help">{channelBlocked ?? tr('agents.agentHere.channelNote')}</p>
        )}
        {favorite?.kind === 'offer' && (
          <label className="checkbox">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            {tr('agents.agentHere.keepFavorite')}
          </label>
        )}
        {keep && (
          <label>
            {tr('agents.agentHere.favoriteName')}
            <input
              value={name}
              placeholder={defaultFavoriteName(folder, sessionName)}
              maxLength={MAX_FAVORITE_NAME}
              aria-invalid={!!nameProblem}
              onChange={(e) => setName(e.target.value)}
            />
            {nameProblem && <span className="field-help agent-launch-error">{nameProblem}</span>}
          </label>
        )}
        {failed && (
          <p role="alert" className="field-help agent-launch-error">
            {failed}
          </p>
        )}
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button
            className="primary"
            // Without a folder yet, the folder field takes the focus.
            ref={knownFolder || editing ? defaultChoice : undefined}
            disabled={!!problem || !!nameProblem}
          >
            {editing ? tr('common.save') : tr('common.start')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
