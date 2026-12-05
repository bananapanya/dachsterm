import { tr } from '../lib/i18n';
import { useLayoutEffect, useMemo, useRef, type ComponentProps } from 'react';
import { FileDecorationsContext, type FileDecorations } from '../components/fileDecorations';
import { FileOpenContext } from '../components/fileOpen';
import { localTargetOf, sessionSource } from '../features/terminal/sessionKind';
import { fileHistoryItem } from '../features/git/fileHistory';
import { fileHistoryOf, requestFileHistory } from '../lib/fileHistoryRequest';
import { useGitFileMarks } from '../features/git/useGitStatus';
import { SidebarFiles as FileSidebar } from '../features/files/SidebarFiles';
import type { TerminalSession } from '../features/terminal/session';
import { editExternally } from '../lib/externalEdit';
import { useHandoff } from '../lib/handoff';
import { errorText } from '../lib/ipc';
import { folderMenu, type FolderMenuActions, type FolderTerminal } from './folderActions';
import { editorOpensFolders, useFolderEditors } from './useFolderEditors';

/**
 * The sidebar's file view with Git marks on its rows, and on its folders the ways out to a
 * terminal, the external editor, a chat and an agent.
 * The file panels never see Git, terminals or agents themselves.
 */
export function SidebarFiles({
  analyzeFolder,
  workspaceFolder,
  startAgent,
  openChat,
  terminal,
  openFile,
  ...props
}: ComponentProps<typeof FileSidebar> & {
  analyzeFolder: (path: string) => void;
  /** Absent where named workspaces are not kept. */
  workspaceFolder?: (session: TerminalSession) => FolderMenuActions['workspaceFolder'];
  startAgent: (folder: string) => void;
  /** Opens a chat whose agent works in this folder (AC.1). */
  openChat: (folder: string) => void;
  terminal: FolderTerminal;
  openFile: (session: TerminalSession, path: string, pinned: boolean) => void;
}) {
  const marks = useGitFileMarks(props.session);
  const session = props.session;
  const localShell = session && localTargetOf(session);
  const editors = useFolderEditors(localShell?.kind === 'shell');
  const handoff = useHandoff();
  const canSearch = handoff.can('fileSearch');
  // The tree reports a listing whenever the decorations change, so what only a menu reads stays
  // out of them and they do not change every render.
  const links = {
    startAgent,
    openChat,
    analyzeFolder,
    workspaceFolder,
    terminal,
    editors,
    handoff,
  };
  const start = useRef(links);
  useLayoutEffect(() => {
    start.current = links;
  });
  const decorations = useMemo<FileDecorations | null>(
    () =>
      session
        ? {
            mark: (path) => marks?.mark(path),
            listed: (folder) => {
              // Where the files are, for the palette's folder actions. A local panel also
              // records it itself, to come back to it after a tab switch.
              session.rememberFileLocation(folder);
              marks?.listed(folder);
            },
            // A file of the repository the tree shows, outside the ignored and untracked ones.
            fileActions: (path) => {
              const source = sessionSource(session);
              const request = source && marks?.tracked(path) && fileHistoryOf(source, path);
              return request
                ? [{ ...fileHistoryItem(() => requestFileHistory(request)), separated: true }]
                : [];
            },
            folderActions: (path) =>
              folderMenu(session, path, {
                openHere: (folder) => start.current.terminal.openHere(session, folder),
                insertPath: (folder) => start.current.terminal.insertPath(session, folder),
                openInEditor:
                  localShell && editorOpensFolders(start.current.editors)
                    ? (folder) =>
                        void editExternally(
                          { kind: 'local', targetId: localShell.id },
                          session.profile.id,
                          folder,
                        ).catch((e) => session.notice(errorText(e)))
                    : undefined,
                openChat: (folder) => start.current.openChat(folder),
                startAgent: (folder) => start.current.startAgent(folder),
                search: canSearch
                  ? (root) => {
                      const source = sessionSource(session);
                      if (source && source.kind !== 'ftp')
                        start.current.handoff.send({
                          kind: 'fileSearch',
                          source,
                          root,
                          mode: 'name',
                        });
                    }
                  : undefined,
                // Read when the menu opens: a workspace may have opened since the listing.
                workspaceFolder: start.current.workspaceFolder?.(session),
              }).concat(
                // Disk use is measured over the SSH connection, so only a server's folders offer it.
                session.kind === 'ssh'
                  ? [
                      {
                        label: tr('app.sidebarFiles.folderSizeAnalysis'),
                        run: () => start.current.analyzeFolder(path),
                      },
                    ]
                  : [],
              ),
          }
        : marks,
    [marks, session, localShell, canSearch],
  );
  const opener = session && ((path: string, pinned: boolean) => openFile(session, path, pinned));
  return (
    <FileDecorationsContext.Provider value={decorations}>
      <FileOpenContext.Provider value={opener ?? null}>
        <FileSidebar {...props} />
      </FileOpenContext.Provider>
    </FileDecorationsContext.Provider>
  );
}
