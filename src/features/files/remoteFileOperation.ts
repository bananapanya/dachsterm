import { rememberEditor } from '../../lib/externalEdit';
import { tr } from '../../lib/i18n';
import type { BatchOutcome } from './fileList';

/** The directory and targets are captured when the user opens the dialog. */
export type RemoteFileOperation =
  | { kind: 'mkdir' | 'newfile'; directory: string }
  | { kind: 'rename'; directory: string; path: string; value: string }
  | { kind: 'chmod'; directory: string; paths: string[]; count: number; value: string }
  | { kind: 'compress' | 'extract'; directory: string; paths: string[]; value: string }
  | { kind: 'delete'; directory: string; paths: string[]; names: string[] }
  | { kind: 'edit'; path: string }
  | { kind: 'discard'; transferId: string }
  | { kind: 'overwrite'; editId: string }
  | { kind: 'saveAs'; editId: string; value: string };

export type RemoteFilePreferences = {
  archiveFormat: string;
  archiveEncoding: string;
  archiveLimit: number;
  editor: string;
  editorArgs: string;
  fileEncoding: string;
  uploadMode: string;
};

export type RemoteFileActions = {
  connectionId: string;
  profileId: string;
  run: (command: string, args: Record<string, unknown>) => Promise<boolean>;
  remove: (paths: string[], directory: string) => Promise<BatchOutcome | null>;
  refresh: (directory: string) => void | Promise<void>;
  setWorking: (working: boolean) => void;
};

/** Returns whether to close this confirmation; the listing keeps any per-path errors. */
export async function submitRemoteFileOperation(
  operation: RemoteFileOperation,
  value: string,
  preferences: RemoteFilePreferences,
  { connectionId: id, profileId, run, remove, refresh, setWorking }: RemoteFileActions,
  fail: (message: string) => void,
): Promise<boolean> {
  switch (operation.kind) {
    case 'edit': {
      let args: unknown;
      try {
        args = JSON.parse(preferences.editorArgs);
      } catch {
        // Invalid JSON and a JSON value of the wrong type share the same form error.
      }
      if (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) {
        fail(tr('sftp.filePanel.theEditorMustBeA'));
        return false;
      }
      rememberEditor(preferences.editor, preferences.uploadMode, preferences.editorArgs);
      return run('edit_start', {
        id,
        profileId,
        path: operation.path,
        program: preferences.editor,
        args,
        encoding: preferences.fileEncoding,
        uploadMode: preferences.uploadMode,
      });
    }
    case 'discard':
      return run('transfer_discard', { id: operation.transferId, connectionId: id });
    case 'overwrite':
    case 'saveAs':
      return run('edit_resolve', {
        id: operation.editId,
        connectionId: id,
        profileId,
        choice: operation.kind,
        path: operation.kind === 'saveAs' ? value : null,
      });
    case 'delete': {
      const outcome = await remove(operation.paths, operation.directory);
      // Retrying a partially completed deletion could remove a replacement at a completed path.
      // Return to the refreshed listing so the user can select the remaining files.
      return outcome !== null && (outcome.errors.length === 0 || outcome.completed.length > 0);
    }
    case 'compress':
    case 'extract': {
      setWorking(true);
      try {
        const ok = await run('archive_run', {
          id,
          request: {
            operation: operation.kind,
            paths: operation.paths,
            target: value,
            format: preferences.archiveFormat,
            encoding: preferences.archiveEncoding,
            limitMb: preferences.archiveLimit,
          },
        });
        if (!ok) return false;
      } finally {
        setWorking(false);
      }
      break;
    }
    case 'chmod':
      for (const path of operation.paths) {
        if (!(await run('sftp_change', { id, operation: 'chmod', path, value }))) return false;
      }
      break;
    case 'mkdir':
    case 'newfile':
    case 'rename': {
      const destination = `${operation.directory.replace(/\/$/, '')}/${value}`;
      const ok = await run('sftp_change', {
        id,
        operation: operation.kind,
        path: operation.kind === 'rename' ? operation.path : destination,
        value: operation.kind === 'rename' ? destination : value,
      });
      if (!ok) return false;
      break;
    }
  }
  await refresh(operation.directory);
  return true;
}
