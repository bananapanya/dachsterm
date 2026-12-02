import { tr } from '../../lib/i18n';
import { useId, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import type { Profile } from '../../lib/ipc';
import { folderProblem } from '../../lib/shell';
import { chatDefaults } from './chatDefaults';
import { recentFolders } from './chatFolders';
import { chatPrograms, localFolder, type ChatProgram } from './chatPlaces';
import { modesOf } from './chatText';

/** The mode a new chat of `program` starts in, from the settings (AC.6). */
const defaultMode = (program: ChatProgram) => chatDefaults().start[program].mode || 'default';

/**
 * The start screen (AC.6): asks where the chat's agent works, on the server, offering the
 * session's recent folders, or on this PC when there is no session, which agent runs and in which
 * permission mode. The mode starts as the settings' default for the agent.
 */
export function ChatOpenDialog({
  profile,
  folder: given,
  program: initial,
  open,
  close,
}: {
  profile: Profile | null;
  /** The folder to start with, such as the shell's folder of the tab that asked. */
  folder?: string;
  /** The agent picked last in the title bar's chat entry. */
  program: ChatProgram;
  open: (folder: string, program: ChatProgram, mode: string) => void;
  close: () => void;
}) {
  const [recent] = useState(() => (profile ? recentFolders(profile.id) : []));
  const [folder, setFolder] = useState(given ?? recent[0] ?? '');
  const [program, setProgram] = useState(initial);
  const [mode, setMode] = useState(() => defaultMode(initial));
  const chosen = modesOf(program).find((m) => m.value === mode);
  const list = useId();
  const typed = folder.trim();
  const error = profile
    ? folderProblem(typed)
    : localFolder(typed)
      ? null
      : tr('lib.shell.checkFolderPath');
  return (
    <Dialog
      title={tr('chat.chatOpenDialog.openInChat')}
      description={
        profile
          ? tr('chat.chatOpenDialog.agentWorkingDirectory', { name: profile.name })
          : tr('chat.chatOpenDialog.localWorkingDirectory')
      }
      size="small"
      close={close}
    >
      <form
        className="chat-open"
        onSubmit={(e) => {
          e.preventDefault();
          if (!error) open(typed, program, mode);
        }}
      >
        <label>
          {tr('common.folder')}
          <input
            value={folder}
            list={list}
            autoFocus
            placeholder={
              profile
                ? tr('chat.chatOpenDialog.clearToUseLoginFolder')
                : tr('chat.chatOpenDialog.clearToUseHomeFolder')
            }
            spellCheck={false}
            maxLength={4096}
            aria-invalid={!!error}
            onChange={(e) => setFolder(e.target.value)}
          />
          <datalist id={list}>
            {recent.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
          <span className={`field-help${error ? ' chat-open-error' : ''}`}>
            {error ?? tr('chat.chatOpenDialog.youCanAlsoRightClick')}
          </span>
        </label>
        <label>
          {tr('settings.agents')}
          <select
            value={program}
            onChange={(e) => {
              const next = e.target.value as ChatProgram;
              setProgram(next);
              setMode(defaultMode(next));
            }}
          >
            {chatPrograms.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <span className="field-help">
            {profile
              ? tr('chat.chatOpenDialog.runAProgramInstalledOn')
              : tr('chat.chatOpenDialog.runAProgramInstalledLocally')}
          </span>
        </label>
        <label>
          {tr('chat.chatOpenDialog.permission')}
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            {modesOf(program).map((m) => (
              <option key={m.value} value={m.value}>
                {m.risky ? tr('chat.chatPanels.dangerous', { label: m.label }) : m.label}
              </option>
            ))}
          </select>
          <span className={`field-help${chosen?.risky ? ' chat-risky-note' : ''}`}>
            {chosen?.risky ? tr('chat.chatOpenDialog.riskyMode') : chosen?.detail}
          </span>
        </label>
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button className="primary" disabled={!!error}>
            {tr('common.open')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
