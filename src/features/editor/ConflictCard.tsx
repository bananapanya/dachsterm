import { tr } from '../../lib/i18n';
import { useState } from 'react';
import { conflictKind, type Conflict, type ConflictKind } from './fileSave';
import { ConfirmDialog } from './FileDialogs';

const messages: Record<ConflictKind, string> = {
  get changed() {
    return tr('editor.conflictCard.theFileWasOpenedAnd');
  },
  get removed() {
    return tr('editor.conflictCard.fileWasDeletedAndNot');
  },
  get taken() {
    return tr('editor.conflictCard.aFileWithTheSame');
  },
};
const overwriteLabels: Record<ConflictKind, string> = {
  get changed() {
    return tr('editor.conflictCard.overwrite');
  },
  get removed() {
    return tr('editor.conflictCard.createNew');
  },
  get taken() {
    return tr('editor.conflictCard.overwrite');
  },
};

/** The save stopped because the file is not what the user read. */
export function ConflictCard({
  conflict,
  busy,
  comparing,
  overwrite,
  compare,
  cancel,
}: {
  conflict: Conflict;
  busy: boolean;
  comparing: boolean;
  overwrite: () => void;
  compare: () => void;
  cancel: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const kind = conflictKind(conflict);
  return (
    <div
      className="file-conflict"
      role="alertdialog"
      aria-label={tr('editor.conflictCard.saveConflict')}
    >
      <p>{messages[kind]}</p>
      <div className="file-conflict-actions">
        <button className="danger" disabled={busy} onClick={() => setConfirming(true)}>
          {overwriteLabels[kind]}
        </button>
        {kind !== 'removed' && (
          <button disabled={busy} aria-pressed={comparing} onClick={compare}>
            {comparing
              ? tr('editor.conflictCard.closeComparison')
              : tr('editor.conflictCard.viewServerContent')}
          </button>
        )}
        <button disabled={busy} onClick={cancel}>
          {tr('common.cancel')}
        </button>
      </div>
      {confirming && (
        <ConfirmDialog
          title={tr('editor.conflictCard.overwriteFile')}
          action={overwriteLabels[kind]}
          confirm={() => {
            setConfirming(false);
            overwrite();
          }}
          cancel={() => setConfirming(false)}
        >
          <p>{conflict.path}</p>
          <p>{tr('editor.conflictCard.theContentOfThisFile')}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
