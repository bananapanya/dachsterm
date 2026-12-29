import { tr } from '../../lib/i18n';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import type { Profile } from '../../lib/ipc';
import { folderProblem } from '../../lib/shell';
import { chatDefaults } from './chatDefaults';
import { recentFoldersAt } from './chatFolders';
import { chatPrograms, localFolder, type ChatProgram } from './chatPlaces';
import { modesOf } from './chatText';
import { PlaceFolderFields } from './PlaceFolderFields';

/** The mode a new chat of `program` starts in, from the settings (AC.6). */
const defaultMode = (program: ChatProgram) => chatDefaults().start[program].mode || 'default';

/**
 * The start screen (AC.6): asks where the chat's agent works, on the server, offering the
 * session's recent folders, or on this PC when there is no session, which agent runs and in which
 * permission mode. The mode starts as the settings' default for the agent. With `places` the user
 * chooses the computer too, and with `keeps` the folder can go to the favorites (AC.14).
 */
export function ChatOpenDialog({
  profile: at,
  places,
  keep,
  folder: given,
  program: initial,
  open,
  close,
}: {
  profile: Profile | null;
  /** The computers to choose from, null for this PC. Without them the chat opens at `profile`. */
  places?: readonly (Profile | null)[];
  /** Keeps the folder as a favorite when asked to; returns why it could not be kept. */
  keep?: (chat: { profile: Profile | null; folder: string; program: ChatProgram }) => string | null;
  /** The folder to start with, such as the shell's folder of the tab that asked. */
  folder?: string;
  /** The agent picked last in the title bar's chat entry. */
  program: ChatProgram;
  open: (folder: string, program: ChatProgram, mode: string, profile: Profile | null) => void;
  close: () => void;
}) {
  const [profile, setProfile] = useState(at);
  const [folder, setFolder] = useState(() => given ?? recentFoldersAt(at?.id ?? null)[0] ?? '');
  const [favorite, setFavorite] = useState(false);
  const [failed, setFailed] = useState('');
  const [program, setProgram] = useState(initial);
  const [mode, setMode] = useState(() => defaultMode(initial));
  const chosen = modesOf(program).find((m) => m.value === mode);
  const thisPc = tr('chat.chatSession.thisPc');
  const typed = folder.trim();
  const error = profile
    ? folderProblem(typed)
    : localFolder(typed)
      ? null
      : tr('lib.shell.checkFolderPath');
  return (
    <Dialog
      title={
        places ? tr('chat.chatOpenDialog.newChatInAFolder') : tr('chat.chatOpenDialog.openInChat')
      }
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
          if (error) return;
          const problem = favorite && keep?.({ profile, folder: typed, program });
          if (problem) setFailed(problem);
          else open(typed, program, mode, profile);
        }}
      >
        <PlaceFolderFields
          places={places?.map((p) => ({ value: p?.id ?? '', label: p?.name ?? thisPc }))}
          place={profile?.id ?? ''}
          setPlace={(id) => {
            const next = places?.find((p) => (p?.id ?? '') === id) ?? null;
            setProfile(next);
            setFolder(recentFoldersAt(next?.id ?? null)[0] ?? '');
          }}
          remote={!!profile}
          browse={!profile}
          folder={folder}
          setFolder={setFolder}
          recent={recentFoldersAt(profile?.id ?? null)}
          error={error}
          help={tr('chat.chatOpenDialog.youCanAlsoRightClick')}
        />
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
        {keep && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={favorite}
              onChange={(e) => setFavorite(e.target.checked)}
            />
            {tr('chat.chatOpenDialog.keepFavorite')}
          </label>
        )}
        {failed && (
          <p role="alert" className="field-help chat-open-error">
            {failed}
          </p>
        )}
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
