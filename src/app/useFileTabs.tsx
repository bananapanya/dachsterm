import { useEffect, useRef, useState } from 'react';
import { UnsavedDialog } from '../features/editor/FileDialogs';
import type { GitDiffTarget } from '../features/editor/gitFileDiff';
import { BlameStatusItem } from '../features/git/BlameStatusItem';
import { repoFilePath } from '../features/git/gitViewModel';
import { FileStatusItems } from '../features/editor/FileStatusItems';
import { fileDocument, unsavedFileIds } from '../features/editor/fileDocuments';
import { requestLine } from '../features/editor/lineRequests';
import type { TerminalSession } from '../features/terminal/session';
import { sessionSource } from '../features/terminal/sessionKind';
import { fileHistoryOf, requestFileHistory } from '../lib/fileHistoryRequest';
import { errorText } from '../lib/ipc';
import { isMac } from '../lib/platform';
import { sameSource, type Source } from '../lib/source';
import type { AppShortcut } from './appShortcuts';
import { chooseDocument, type PickedDocument } from './documentPicker';
import {
  FileCell,
  FileTabHeader,
  keyOf,
  refOf,
  titleOf,
  type FileOwner,
  type FileTab,
} from './FileTabCells';
import { commitDiffTarget, diffOpeners, sameDiffTarget, stagesDiffTarget } from './gitDiffTabs';
import { sessionKey } from './tabOpening';
import type { Workspace } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';
import { replacedPreview, type DocumentPlacement, type DocumentRef } from './workspaceTabs';

/** Files waiting on the save question. `settle` answers a window close instead of closing tabs. */
type Closing = { ids: string[]; busy: boolean; settle?: (closed: boolean) => void };

const ownedBy = (session: TerminalSession): FileOwner => ({
  kind: 'terminal',
  sessionTabId: session.tabId,
  connectionId: session.connectionId,
});
/** Only a Windows path uses a backslash as a separator; elsewhere it is part of a file name. */
const windowsPath = (path: string) => /^([A-Za-z]:|\\\\)/.test(path);
/** Remote servers and WSL can keep distinct files with canonically equivalent names. */
const comparable = (source: Source, path: string) => {
  if (source.kind !== 'local') return path;
  if (isMac) return path.normalize('NFC');
  return windowsPath(path) ? path.replaceAll('\\', '/') : path;
};
const nameOf = (path: string) => path.split(windowsPath(path) ? /[\\/]/ : '/').pop() || path;

/** File tabs (GE.5), and where the file panels meet the workspace. */
export type FileTabOpeners = Pick<
  ReturnType<typeof useFileTabs>,
  'open' | 'openDiff' | 'openCommitFile' | 'openCompare'
>;

export function useFileTabs({
  workspace,
  sessions,
  narrow,
  fail,
}: {
  workspace: Workspace;
  sessions: TerminalSession[];
  narrow: boolean;
  /** Reports what kept the tools menu from opening a document. */
  fail: (message: string) => void;
}) {
  const [files, setFiles] = useState<FileTab[]>([]);
  const [closing, setClosing] = useState<Closing | null>(null);
  /** Set once the user chose to leave unsaved work, so a reload is not refused after that. */
  const leaving = useRef(false);
  const find = (id: string) => files.find((file) => file.id === id);
  const fileOf = (key: string) => files.find((item) => keyOf(item) === key);
  const sessionOf = ({ owner }: FileTab) =>
    owner.kind === 'terminal'
      ? sessions.find((session) => session.tabId === owner.sessionTabId)
      : undefined;
  const openedFile = (source: Source, path: string) =>
    files.find(
      (file) =>
        !file.diff &&
        sameSource(file.source, source) &&
        comparable(source, file.path) === comparable(source, path),
    );
  const focused = fileOf(workspace.focusedGroup.active);
  const focusedId = focused?.id;
  /** A diff is tied to its file in the repository, so Ctrl+Shift+S keeps its usual meaning there. */
  const savesAs = !!focused && !focused.diff;

  useEffect(() => {
    if (!focusedId) return;
    // On the window, not the editor, so it also works from a Markdown preview or the tab header.
    const onKey = (e: KeyboardEvent) => {
      const save = e.code === 'KeyS' && (e.ctrlKey || e.metaKey) && !e.altKey;
      if (!save || document.querySelector('dialog[open]') || (e.shiftKey && !savesAs)) return;
      e.preventDefault();
      const document_ = fileDocument(focusedId);
      if (e.shiftKey) document_?.saveAs();
      else void document_?.save();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusedId, savesAs]);

  const show = (tab: DocumentRef, placement: DocumentPlacement, file: FileTab) => {
    const replaced = replacedPreview(workspace.layout, tab, placement);
    setFiles((old) => [...old.filter((item) => keyOf(item) !== replaced), file]);
    workspace.openDocument(tab, placement);
  };
  const showExisting = (file: FileTab, pinned: boolean) => {
    workspace.openDocument(refOf(file));
    if (pinned) workspace.pinDocument(keyOf(file));
  };
  /** `beside` is a tab the file must not cover, such as the search tab; `line` is one to show. */
  const open = (s: TerminalSession, path: string, pinned: boolean, beside?: string, line = 0) => {
    const source = sessionSource(s);
    if (!source) return;
    const existing = openedFile(source, path);
    const id = existing?.id ?? crypto.randomUUID();
    if (line) requestLine(id, line);
    if (existing) return showExisting(existing, pinned);
    const tab: DocumentRef = { kind: 'file', id, preview: !pinned };
    // An FTP tab is its own file list, which a click must not cover.
    const kept = beside ?? (s.kind === 'ftp' ? sessionKey(s) : undefined);
    const placement: DocumentPlacement = kept && !narrow ? { keepVisible: kept } : {};
    show(tab, placement, { id, source, path, name: nameOf(path), owner: ownedBy(s) });
  };
  /** A deliberate choice in the OS picker, so it is pinned rather than a preview. */
  const openPicked = ({ source, path }: PickedDocument) => {
    const existing = openedFile(source, path);
    if (existing) return showExisting(existing, true);
    const id = crypto.randomUUID();
    // macOS gives a Korean name decomposed. The path stays as it is, since it names the real file.
    const name = nameOf(path).normalize('NFC');
    show(
      { kind: 'file', id, preview: false },
      {},
      { id, source, path, name, owner: { kind: 'none' } },
    );
  };
  // The picker can stay open for a long time, and the tabs can change while it does.
  const latestOpenPicked = useRef(openPicked);
  useEffect(() => {
    latestOpenPicked.current = openPicked;
  });
  const pickDocument = () => {
    chooseDocument().then(
      (picked) => {
        if (picked) latestOpenPicked.current(picked);
      },
      (e: unknown) => fail(errorText(e)),
    );
  };
  /** A diff tab belongs to the terminal or the file tab it was opened from. */
  const showDiff = (
    from: TerminalSession | FileTab,
    diff: GitDiffTarget | null,
    pinned: boolean,
  ) => {
    const source = 'owner' in from ? from.source : sessionSource(from);
    if (!source || !diff) return;
    const existing = files.find(
      (file) => file.diff && sameSource(file.source, source) && sameDiffTarget(file.diff, diff),
    );
    if (existing) return showExisting(existing, pinned);
    const id = crypto.randomUUID();
    show(
      { kind: 'diff', id, preview: !pinned },
      {},
      {
        id,
        source,
        path: repoFilePath(diff.folder, diff.path),
        name: nameOf(diff.path),
        owner: 'owner' in from ? from.owner : ownedBy(from),
        diff,
      },
    );
  };
  const { openDiff, openCommitFile, openCompare } = diffOpeners(showDiff);
  const closeTabs = (ids: string[]) => {
    const closed = files.filter((item) => ids.includes(item.id));
    setFiles((old) => old.filter((item) => !ids.includes(item.id)));
    closed.forEach((file) => workspace.close(keyOf(file)));
  };
  const close = (key: string) => {
    const file = fileOf(key);
    if (!file) return false;
    if (!fileDocument(file.id)?.dirty) {
      closeTabs([file.id]);
      return true;
    }
    // Asked once for several tabs, as "close other tabs" closes them one by one.
    setClosing((old) =>
      old ? { ...old, ids: [...old.ids, file.id] } : { ids: [file.id], busy: false },
    );
    return true;
  };
  const answerClosing = (done: Closing, closed: boolean, tabs: string[]) => {
    setClosing(null);
    if (done.settle) done.settle(closed);
    else closeTabs(tabs);
  };
  const saveClosing = async (current: Closing) => {
    setClosing({ ...current, busy: true });
    const outcomes = await Promise.all(
      current.ids.map((id) => fileDocument(id)?.save() ?? Promise.resolve('failed' as const)),
    );
    const saved = current.ids.filter((_, index) => outcomes[index] === 'saved');
    const failed = current.ids.filter((id) => !saved.includes(id));
    answerClosing(current, !failed.length, saved);
    // A conflict or an error is shown on the tab itself.
    const firstFailed = find(failed[0]);
    if (firstFailed) workspace.openDocument(refOf(firstFailed));
  };
  const closingNames = closing?.ids.map((id) => find(id)?.name ?? '');
  const dialog = closing && closingNames && (
    <UnsavedDialog
      names={closingNames}
      canSave={closing.ids.every((id) => fileDocument(id)?.canSave)}
      busy={closing.busy}
      save={() => void saveClosing(closing)}
      discard={() => {
        if (closing.settle) leaving.current = true;
        answerClosing(closing, true, closing.ids);
      }}
      cancel={() => answerClosing(closing, false, [])}
    />
  );
  return {
    open,
    pickDocument,
    openDiff,
    openCommitFile,
    openCompare,
    /** The tab menu's "file history": null for a diff, an FTP file or one whose terminal closed. */
    history: (key: string) => {
      const file = fileOf(key);
      const request =
        file && !file.diff && sessionOf(file) && fileHistoryOf(file.source, file.path);
      return request ? () => requestFileHistory(request) : null;
    },
    close,
    dialog,
    /** Asks about unsaved files before the window closes. */
    confirmWindowClose: () => {
      const ids = unsavedFileIds();
      if (!ids.length) return Promise.resolve(true);
      return new Promise<boolean>((settle) => setClosing({ ids, busy: false, settle }));
    },
    hasUnsaved: () => !leaving.current && unsavedFileIds().length > 0,
    /** Ctrl+Shift+S is "save as" while a file tab has the focus. */
    keepsShortcut: (shortcut: AppShortcut) => shortcut.name === 'commands' && savesAs,
    reloadable: (key: string) => !!fileOf(key) && !!fileDocument(fileOf(key)!.id),
    reload: (key: string) => {
      const file = fileOf(key);
      if (file) fileDocument(file.id)?.reload();
    },
    order: files.map((file): TabRef => refOf(file)),
    /** The words on a file or diff tab's header, for the palette. */
    title: (key: string) => {
      const file = fileOf(key);
      return file && titleOf(file);
    },
    /** The terminal a focused file tab came from, so the sidebar stays on its connection. */
    owner: (key: string) => {
      const file = fileOf(key);
      return file && sessionOf(file);
    },
    status: (tab: TabRef | undefined) =>
      tab?.kind === 'file' ? (
        <>
          <BlameStatusItem id={tab.id} />
          <FileStatusItems id={tab.id} />
        </>
      ) : undefined,
    renderTab: (tab: DocumentRef, active: boolean, select: () => void) => {
      const file = find(tab.id);
      const key = tabKey(tab);
      return (
        file && (
          <FileTabHeader
            file={file}
            italic={tab.preview}
            active={active}
            select={select}
            close={() => close(key)}
            pin={() => workspace.pinDocument(key)}
          />
        )
      );
    },
    renderCell: (tab: DocumentRef) => {
      const file = find(tab.id);
      return (
        file && (
          <FileCell
            file={file}
            owner={sessionOf(file)}
            pin={() => workspace.pinDocument(tabKey(tab))}
            openCommitFile={(commitFile, origin, root, pinned) =>
              showDiff(file, commitDiffTarget(commitFile, origin, root), pinned)
            }
            openSides={(root, path) => showDiff(file, stagesDiffTarget(root, path), true)}
            renamed={(path) =>
              setFiles((old) =>
                old.map((item) =>
                  item.id === file.id ? { ...item, path, name: nameOf(path) } : item,
                ),
              )
            }
          />
        )
      );
    },
  };
}
