import { tr } from '../../lib/i18n';
import { useId, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import type { Profile } from '../../lib/ipc';
import { folderProblem } from '../../lib/shell';
import { recentFolders } from './chatFolders';
import { chatPrograms, type ChatProgram } from './chatPlaces';

/** Asks where on the server the chat's agent works, offering the session's recent folders. */
export function ChatOpenDialog({
  profile,
  program: initial,
  open,
  close,
}: {
  profile: Profile;
  /** The agent picked last in the title bar's chat entry. */
  program: ChatProgram;
  open: (folder: string, program: ChatProgram) => void;
  close: () => void;
}) {
  const [recent] = useState(() => recentFolders(profile.id));
  const [folder, setFolder] = useState(recent[0] ?? '');
  const [program, setProgram] = useState(initial);
  const list = useId();
  const typed = folder.trim();
  const error = folderProblem(typed);
  return (
    <Dialog
      title={tr('chat.chatOpenDialog.openInChat')}
      description={tr('chat.chatOpenDialog.agentWorkingDirectory', { name: profile.name })}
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
            placeholder={tr('chat.chatOpenDialog.clearToUseLoginFolder')}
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
          <span className="field-help">{tr('chat.chatOpenDialog.runAProgramInstalledOn')}</span>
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
