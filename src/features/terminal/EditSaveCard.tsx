import { tr } from '../../lib/i18n';
import { useState } from 'react';
import type { ExternalEdit } from '../../lib/externalEdit';
import { editFileName, type EditSaveAnswer } from './editSave';
import './agentSign.css';

type Step = 'choose' | 'overwrite' | 'saveAs';

/**
 * Shown in the pane like the signature card and, like it, takes no focus on its own: keys typed
 * into the terminal cannot answer it. Focus moves only after the user opens a further step.
 */
export function EditSaveCard({
  edit,
  answer,
}: {
  edit: ExternalEdit;
  answer: (answer: EditSaveAnswer) => Promise<void> | void;
}) {
  const [step, setStep] = useState<Step>('choose');
  const [path, setPath] = useState(`${edit.remote}.copy`);
  const conflict = edit.status === 'conflict';
  return (
    <div
      className="trust-card agent-sign-card"
      role="alertdialog"
      aria-label={tr('terminal.editSaveCard.confirmExternalEditorSave')}
    >
      <h2>
        {conflict
          ? tr('terminal.editSaveCard.serverFileHasAlsoBeen')
          : tr('terminal.editSaveCard.uploadToServerFile')}
      </h2>
      <p>
        {conflict
          ? tr('terminal.editSaveCard.theServerContentHasChanged')
          : tr('terminal.editSaveCard.savedVersionFromExternalEditor')}
      </p>
      <dl>
        <dt>{tr('tree.files')}</dt>
        <dd>{editFileName(edit)}</dd>
        <dt>{tr('terminal.editSaveCard.serverPath')}</dt>
        <dd>
          <code>{edit.remote}</code>
        </dd>
      </dl>
      {step === 'overwrite' && (
        <>
          <p role="status">{tr('terminal.editSaveCard.youWillLoseChangesFrom')}</p>
          <div className="form-actions">
            <button autoFocus onClick={() => setStep('choose')}>
              {tr('common.cancel')}
            </button>
            <button className="danger" onClick={() => void answer({ action: 'overwrite' })}>
              {tr('terminal.editSaveCard.overwrite')}
            </button>
          </div>
        </>
      )}
      {step === 'saveAs' && (
        <form
          className="agent-sign-unlock"
          onSubmit={(e) => {
            e.preventDefault();
            void answer({ action: 'saveAs', path });
          }}
        >
          <label>
            {tr('terminal.editSaveCard.newServerPath')}
            <input
              autoFocus
              autoComplete="off"
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
          </label>
          <div className="form-actions">
            <button type="button" onClick={() => setStep('choose')}>
              {tr('common.cancel')}
            </button>
            <button type="submit" className="primary" disabled={!path.trim()}>
              {tr('common.upload')}
            </button>
          </div>
        </form>
      )}
      {step === 'choose' && (
        <div className="form-actions">
          <button onClick={() => void answer({ action: 'cancel' })}>
            {tr('terminal.editSaveCard.cancelPreserveModifiedVersion')}
          </button>
          {conflict ? (
            <>
              <button onClick={() => void answer({ action: 'reload' })}>
                {tr('terminal.editSaveCard.downloadAgain')}
              </button>
              <button onClick={() => setStep('saveAs')}>
                {tr('terminal.editSaveCard.differentName')}
              </button>
              <button onClick={() => setStep('overwrite')}>
                {tr('terminal.editSaveCard.overwrite2')}
              </button>
            </>
          ) : (
            <>
              <button onClick={() => void answer({ action: 'connectionAuto' })}>
                {tr('terminal.editSaveCard.autoUploadDuringConnection')}
              </button>
              <button className="primary" onClick={() => void answer({ action: 'upload' })}>
                {tr('common.upload')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
