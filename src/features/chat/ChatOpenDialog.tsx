import { tr } from '../../lib/i18n';
import { useId, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import type { Profile } from '../../lib/ipc';
import { folderProblem } from '../../lib/shell';
import { recentFolders } from './chatFolders';
import { chatPrograms, localFolder, type ChatProgram } from './chatPlaces';

/**
 * Asks where the chat's agent works: on the server, offering the session's recent folders, or on
 * this PC when there is no session.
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
  open: (folder: string, program: ChatProgram) => void;
  close: () => void;
}) {
  const [recent] = useState(() => (profile ? recentFolders(profile.id) : []));
  const [folder, setFolder] = useState(given ?? recent[0] ?? '');
  const [program, setProgram] = useState(initial);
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
          if (!error) open(typed, program);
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
          <select value={program} onChange={(e) => setProgram(e.target.value as ChatProgram)}>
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
