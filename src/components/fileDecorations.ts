import { tr } from '../lib/i18n';
import { createContext, useContext } from 'react';
import type { MenuItem } from './ContextMenu';

/** A letter for a changed file, or `folder` for a folder with changes inside. */
export type FileMark = 'M' | 'A' | 'D' | '?' | 'U' | 'folder';
/**
 * Marks for the rows of a file tree, given by the app so the tree needs no knowledge of where they
 * come from. Paths are absolute. `listed` reports each listing, which may refresh the marks.
 * `folderActions` adds the app's own items to a folder's menu, such as starting an agent there,
 * and `fileActions` to a file's, such as its Git history.
 */
export type FileDecorations = {
  mark(path: string): FileMark | undefined;
  listed(folder: string): void;
  folderActions?(path: string): MenuItem[];
  fileActions?(path: string): MenuItem[];
};
export const fileMarkLabels: Record<FileMark, string> = {
  get M() {
    return tr('components.fileDecorations.edit');
  },
  get A() {
    return tr('common.add');
  },
  get D() {
    return tr('common.delete');
  },
  get '?'() {
    return tr('components.fileDecorations.notTracked');
  },
  get U() {
    return tr('components.fileDecorations.conflict');
  },
  get folder() {
    return tr('components.fileDecorations.childChangesDetected');
  },
};
export const FileDecorationsContext = createContext<FileDecorations | null>(null);
export const useFileDecorations = () => useContext(FileDecorationsContext);
