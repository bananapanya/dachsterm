import { useState } from 'react';
import { call, errorText } from '../../lib/ipc';
import type { BatchOutcome } from './fileList';
import type { FileClipboard } from './useFileQueues';

export function useRemoteFileBatch(
  id: string,
  refresh: (directory: string) => void | Promise<void>,
  setWorking: (working: boolean) => void,
  setError: (message: string) => void,
) {
  const [clipboard, setClipboard] = useState<FileClipboard | null>(null);
  async function copySelection(operation: 'copy' | 'move', paths: string[]) {
    if (!paths.length) return;
    try {
      setClipboard(
        await call<FileClipboard>('file_clipboard', {
          action: 'set',
          value: { sourceId: id, operation, paths },
        }),
      );
      setError('');
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function batch(
    operation: 'copy' | 'move' | 'delete',
    paths: string[],
    sourceId: string,
    directory: string,
  ) {
    setWorking(true);
    try {
      const result = await call<BatchOutcome>('file_batch', {
        id,
        sourceId,
        operation,
        paths,
        directory,
      });
      if (operation === 'move' && clipboard) {
        const remaining = clipboard.paths.filter((p) => !result.completed.includes(p));
        setClipboard(
          await call<FileClipboard | null>('file_clipboard', {
            action: remaining.length ? 'set' : 'clear',
            value: remaining.length ? { ...clipboard, paths: remaining } : null,
          }),
        );
      }
      await refresh(directory);
      setError(result.errors.join('\n'));
      return result;
    } catch (e) {
      setError(errorText(e));
      return null;
    } finally {
      setWorking(false);
    }
  }
  async function paste(directory: string) {
    if (clipboard) await batch(clipboard.operation, clipboard.paths, clipboard.sourceId, directory);
  }
  const remove = (paths: string[], directory: string) => batch('delete', paths, id, directory);
  return { canPaste: !!clipboard, setClipboard, copySelection, paste, remove };
}
