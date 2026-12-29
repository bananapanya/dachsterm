import { useState } from 'react';
import { SuggestInput } from '../../components/SuggestInput';
import { tr } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';

/** A computer an agent can work on, as the place list names it. */
export type PlaceOption = { value: string; label: string };

/**
 * Where an agent works, asked the same way wherever a folder is chosen: the computer, when there is
 * more than one to choose from, and a folder on it, typed, picked from the recent ones or, on this
 * PC, from the system's folder window.
 */
export function PlaceFolderFields({
  places,
  place,
  setPlace,
  remote,
  browse,
  folder,
  setFolder,
  recent,
  error,
  help,
}: {
  /** Absent when the place is given. */
  places?: readonly PlaceOption[];
  place?: string;
  setPlace?: (place: string) => void;
  remote: boolean;
  /** The folder is one the system's folder window can show. */
  browse: boolean;
  folder: string;
  setFolder: (folder: string) => void;
  recent: readonly string[];
  /** Why the folder cannot be used. */
  error: string | null;
  help?: string;
}) {
  const [failed, setFailed] = useState('');
  const note = error ?? (failed || help);
  return (
    <>
      {places && (
        <label>
          {tr('chat.placeFields.place')}
          <select value={place} onChange={(e) => setPlace?.(e.target.value)}>
            {places.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="chat-open-folder">
        <label>
          {tr('common.folder')}
          <SuggestInput
            value={folder}
            options={recent}
            autoFocus
            placeholder={
              remote
                ? tr('chat.chatOpenDialog.clearToUseLoginFolder')
                : tr('chat.chatOpenDialog.clearToUseHomeFolder')
            }
            spellCheck={false}
            maxLength={4096}
            aria-invalid={!!error}
            onValue={setFolder}
          />
        </label>
        {browse && (
          <button
            type="button"
            onClick={() => {
              setFailed('');
              void call<string | null>('chat_pick_folder').then(
                (picked) => picked && setFolder(picked),
                (e) => setFailed(errorText(e)),
              );
            }}
          >
            {tr('chat.chatWork.browse')}
          </button>
        )}
        {note && (
          <span className={`field-help${error || failed ? ' chat-open-error' : ''}`}>{note}</span>
        )}
      </div>
    </>
  );
}
