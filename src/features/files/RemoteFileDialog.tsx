import { useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { savedEditor, savedUploadMode } from '../../lib/externalEdit';
import { tr } from '../../lib/i18n';
import { readSetting } from '../../lib/saveSetting';
import { ArchiveFields } from './ArchiveFields';
import { EditorPicker } from './EditorPicker';
import { operationText } from './fileOperation';
import { PermissionEditor } from './PermissionEditor';
import {
  submitRemoteFileOperation,
  type RemoteFileActions,
  type RemoteFileOperation,
  type RemoteFilePreferences,
} from './remoteFileOperation';

/** Keep these choices for subsequent dialogs on the same connection, including after cancel. */
export function useRemoteFilePreferences() {
  const [options, setOptions] = useState<RemoteFilePreferences>(() => ({
    archiveFormat: 'zip',
    archiveEncoding: 'auto',
    archiveLimit: 2048,
    editor: savedEditor(),
    editorArgs: readSetting('dachsterm.editorArgs') ?? '[]',
    fileEncoding: 'original',
    uploadMode: savedUploadMode(),
  }));
  function change(fields: Partial<RemoteFilePreferences>) {
    setOptions((previous) => ({ ...previous, ...fields }));
  }
  return { ...options, change };
}

function ExternalEditorFields({
  preferences,
  fail,
}: {
  preferences: ReturnType<typeof useRemoteFilePreferences>;
  fail: (message: string) => void;
}) {
  const { editor, editorArgs, fileEncoding, uploadMode, change } = preferences;
  return (
    <>
      <EditorPicker value={editor} change={(editor) => change({ editor })} fail={fail} />
      <label>
        {tr('sftp.filePanel.actionAfterSave')}
        <select value={uploadMode} onChange={(e) => change({ uploadMode: e.target.value })}>
          <option value="ask">{tr('sftp.filePanel.uploadDefault')}</option>
          <option value="auto">{tr('sftp.filePanel.autoUploadOnSave')}</option>
          <option value="manual">{tr('sftp.filePanel.manualUpload')}</option>
        </select>
      </label>
      <label>
        {tr('sftp.filePanel.additionalArgumentsJsonArray')}
        <input
          value={editorArgs}
          onChange={(e) => change({ editorArgs: e.target.value })}
          placeholder='["--new-window"]'
        />
      </label>
      <label>
        {tr('sftp.filePanel.remoteFileContentEncoding')}
        <select value={fileEncoding} onChange={(e) => change({ fileEncoding: e.target.value })}>
          <option value="original">
            {tr('sftp.filePanel.preserveOriginalBytesSelectEncoding')}
          </option>
          <option value="utf-8">UTF-8</option>
          <option value="euc-kr">CP949 / EUC-KR</option>
          <option value="shift_jis">Shift_JIS</option>
          <option value="gbk">GBK</option>
          <option value="big5">Big5</option>
          <option value="windows-1252">Windows-1252</option>
        </select>
        <small>{tr('sftp.filePanel.allOptionsOtherThanPreserve')}</small>
      </label>
      <p className="field-help">{tr('sftp.filePanel.whenSavedInTheEditor')}</p>
    </>
  );
}

export function RemoteFileDialog({
  operation,
  preferences,
  working,
  error: actionError,
  close,
  ...actions
}: RemoteFileActions & {
  operation: RemoteFileOperation;
  preferences: ReturnType<typeof useRemoteFilePreferences>;
  working: boolean;
  error?: string;
  close: () => void;
}) {
  const [value, setValue] = useState('value' in operation ? operation.value : '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const count =
    operation.kind === 'delete'
      ? operation.names.length
      : operation.kind === 'chmod'
        ? operation.count
        : 1;
  const text = operationText(operation.kind, count);
  const busy = working || submitting;

  async function submit() {
    if (inFlight.current || working) return;
    inFlight.current = true;
    setSubmitting(true);
    setError('');
    try {
      if (await submitRemoteFileOperation(operation, value, preferences, actions, setError))
        close();
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Dialog title={text.title} size={operation.kind === 'edit' ? 'medium' : 'small'} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {operation.kind === 'edit' ? (
          <ExternalEditorFields preferences={preferences} fail={setError} />
        ) : operation.kind === 'compress' || operation.kind === 'extract' ? (
          <ArchiveFields
            operation={operation.kind}
            value={value}
            setValue={setValue}
            archiveFormat={preferences.archiveFormat}
            setArchiveFormat={(archiveFormat) => preferences.change({ archiveFormat })}
            archiveEncoding={preferences.archiveEncoding}
            setArchiveEncoding={(archiveEncoding) => preferences.change({ archiveEncoding })}
            archiveLimit={preferences.archiveLimit}
            setArchiveLimit={(archiveLimit) => preferences.change({ archiveLimit })}
          />
        ) : operation.kind === 'discard' ? (
          <p>{tr('sftp.filePanel.deletesQueueRecordsAndPartial')}</p>
        ) : operation.kind === 'delete' ? (
          <p>
            {tr('sftp.filePanel.deletesItemsAndAllContents', {
              value1: operation.names.length,
              value2: operation.names.join(', '),
            })}
          </p>
        ) : operation.kind === 'overwrite' ? (
          <p>{tr('sftp.filePanel.replacesTheCurrentServersFiles')}</p>
        ) : (
          <label>
            {operation.kind === 'chmod'
              ? tr('sftp.filePanel.permissions000777')
              : tr('sftp.filePanel.nameOrPath')}
            <input required value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
        )}
        {operation.kind === 'chmod' && <PermissionEditor value={value} change={setValue} />}
        {(error || actionError) && <p role="alert">{error || actionError}</p>}
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button disabled={busy} className={text.danger ? 'danger' : 'primary'}>
            {busy ? tr('sftp.filePanel.processing') : text.action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
