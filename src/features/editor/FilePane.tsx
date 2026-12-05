import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { openByDefault, opensByDefault } from '../../lib/externalEdit';
import { formatBytes } from '../../lib/formatBytes';
import { errorText } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import { useFileRead } from './fileRead';
import { setFileDocument } from './fileDocuments';
import { forgetLine } from './lineRequests';
import { Notice, Preview } from './FileViews';
import { forgetArchive } from './preview/archiveListing';
import { ArchiveView } from './preview/ArchiveView';
import type { EditorAddons } from '../../lib/editorLines';
import { TextDocument } from './TextDocument';
import './fileTab.css';

export type FilePaneProps = {
  id: string;
  source: Source;
  path: string;
  name: string;
  /** False once the connection the file came from has ended. */
  live: boolean;
  /** The saved session a server file belongs to. Fetching it for another program needs this. */
  profileId?: string;
  pin: () => void;
  /** A save under another name: the tab now shows that file. */
  renamed: (path: string) => void;
  /** Parts the app adds to a text file's editor, such as Git line authors. */
  addons?: EditorAddons;
};

type Opening = { text: string; failed: boolean } | null;

/** A file shown in a tab: the first bytes decide the view, not the name alone. */
export function FilePane({
  id,
  source,
  path,
  name,
  live,
  profileId,
  pin,
  renamed,
  addons,
}: FilePaneProps) {
  const { state, openLarge, chooseEncoding, chosenEncoding, reload, adopt } = useFileRead(
    source,
    path,
  );
  const file = state.status === 'done' ? state.file : null;
  const size = file ? formatBytes(file.size) : '';
  const [opening, setOpening] = useState<Opening>(null);
  const reachable = source.kind === 'local' || (live && !!profileId);
  const open =
    opensByDefault(source) && reachable
      ? () => {
          setOpening(null);
          openByDefault(source, profileId, path).then(
            () =>
              // A program of this computer shows itself. A server file is a copy until it is saved.
              source.kind === 'ssh' &&
              setOpening({
                text: tr('editor.filePane.openedServerFileInDefault'),
                failed: false,
              }),
            (e: unknown) => setOpening({ text: errorText(e), failed: true }),
          );
        }
      : null;
  // A tab that shows no text has nothing to save, but its entry keeps it reachable to reload.
  const textGeneration = state.status === 'done' && file?.kind === 'text' ? state.generation : null;
  useEffect(() => {
    if (textGeneration !== null || file === null) return;
    setFileDocument(id, {
      dirty: false,
      canSave: false,
      save: () => Promise.resolve('failed'),
      saveAs: () => {},
      reload,
    });
    return () => setFileDocument(id, null);
  }, [id, file, textGeneration, reload]);
  useEffect(() => () => forgetArchive(id), [id]);
  useEffect(() => () => forgetLine(id), [id]);
  return (
    <section
      className="file-tab"
      aria-label={tr('editor.filePane.file', { name })}
      data-file-tab={path}
    >
      {!live && (
        <p className="file-tab-banner" role="status">
          {tr('editor.filePane.connectionLostReadOnlyMode')}
        </p>
      )}
      {opening && (
        <p className="file-tab-banner" role={opening.failed ? 'alert' : 'status'}>
          {opening.text}
        </p>
      )}
      {state.status === 'loading' && (
        <div className="editor-loading" role="status">
          {tr('editor.filePane.openingFile')}
        </div>
      )}
      {state.status === 'failed' && (
        <Notice title={tr('editor.filePane.cannotOpenFile')}>
          <p role="alert">{state.message}</p>
          <button onClick={reload}>{tr('editor.filePane.retry')}</button>
        </Notice>
      )}
      {file?.kind === 'text' && textGeneration !== null && (
        <TextDocument
          key={textGeneration}
          id={id}
          file={file}
          source={source}
          path={path}
          name={name}
          live={live}
          chosenEncoding={chosenEncoding}
          chooseEncoding={chooseEncoding}
          reread={reload}
          pin={pin}
          addons={addons}
          moved={(target) => {
            adopt(target);
            renamed(target);
          }}
        />
      )}
      {state.status === 'done' && (file?.kind === 'image' || file?.kind === 'document') && (
        <Preview key={state.generation} file={file} path={path} name={name} open={open} />
      )}
      {file?.kind === 'archive' && (
        <ArchiveView
          id={id}
          source={source}
          path={path}
          format={file.format}
          size={file.size}
          modified={file.modified}
          actions={
            open && (
              <button type="button" className="preview-open" onClick={open}>
                {tr('editor.filePane.openInDefaultProgram')}
              </button>
            )
          }
        />
      )}
      {file?.kind === 'binary' && (
        <Notice title={tr('editor.filePane.thisIsABinaryFile')}>
          <p>
            {file.format} · {size}
          </p>
          {open && <button onClick={open}>{tr('editor.filePane.openInDefaultProgram')}</button>}
        </Notice>
      )}
      {file?.kind === 'large' && (
        <Notice title={tr('editor.filePane.fileIsTooLargeTo')}>
          <p>{richText('editor.filePane.filesLargerThan2mibAre', { size })}</p>
          <button className="primary" onClick={openLarge}>
            {tr('editor.filePane.openInLargerView')}
          </button>
        </Notice>
      )}
      {file?.kind === 'tooLarge' && (
        <Notice title={tr('editor.filePane.thisFileCannotBeOpened')}>
          <p>{richText('editor.filePane.tabsCanOpenUpTo', { size })}</p>
          {/* A server file goes through the same 32MiB fetch, so only a local one can be handed on. */}
          {source.kind === 'local' && open && (
            <button onClick={open}>{tr('editor.filePane.openInDefaultProgram')}</button>
          )}
        </Notice>
      )}
    </section>
  );
}
