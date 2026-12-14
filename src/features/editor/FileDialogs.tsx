import { tr } from '../../lib/i18n';
import { useState, type ReactNode } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';

/** A yes-or-no question whose default is not to do it (roadmap: destructive actions). */
export function ConfirmDialog({
  title,
  action,
  children,
  confirm,
  cancel,
}: {
  title: string;
  action: string;
  children: ReactNode;
  confirm: () => void;
  cancel: () => void;
}) {
  return (
    <Dialog title={title} size="small" close={cancel}>
      {children}
      <div className="form-actions">
        <button ref={defaultChoice} onClick={cancel}>
          {tr('common.cancel')}
        </button>
        <button className="danger" onClick={confirm}>
          {action}
        </button>
      </div>
    </Dialog>
  );
}

export function SaveAsDialog({
  path,
  submit,
  close,
}: {
  path: string;
  submit: (path: string) => void;
  close: () => void;
}) {
  const [target, setTarget] = useState(path);
  const value = target.trim();
  return (
    <Dialog title={tr('editor.fileDialogs.saveAsDifferentName')} size="small" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value) submit(value);
        }}
      >
        <label>
          {tr('editor.fileDialogs.savePath')}
          <input
            autoFocus
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
        </label>
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={!value}>
            {tr('common.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Asked when closing a tab or the window would lose edits. */
export function UnsavedDialog({
  names,
  canSave,
  busy,
  save,
  discard,
  cancel,
}: {
  names: string[];
  canSave: boolean;
  busy: boolean;
  save: () => void;
  discard: () => void;
  cancel: () => void;
}) {
  const title =
    names.length === 1
      ? tr('editor.fileDialogs.save2', { value1: names[0] })
      : tr('editor.fileDialogs.unsavedFiles', { value1: names.length });
  return (
    <Dialog title={title} size="small" close={cancel} closeDisabled={busy}>
      <p>{tr('editor.fileDialogs.unsavedChangesExistIfYou')}</p>
      {names.length > 1 && (
        <ul>
          {names.map((name, index) => (
            <li key={`${name}-${index}`}>{name}</li>
          ))}
        </ul>
      )}
      {!canSave && <p role="status">{tr('editor.fileDialogs.connectionLostOrFileIs')}</p>}
      <div className="form-actions">
        <button ref={defaultChoice} onClick={cancel} disabled={busy}>
          {tr('common.cancel')}
        </button>
        <button className="danger" onClick={discard} disabled={busy}>
          {tr('editor.fileDialogs.notSaved')}
        </button>
        <button className="primary" onClick={save} disabled={busy || !canSave}>
          {busy ? tr('editor.fileDialogs.saving') : tr('common.save')}
        </button>
      </div>
    </Dialog>
  );
}
