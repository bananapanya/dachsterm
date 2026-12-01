import { richText, tr } from '../../lib/i18n';
import { useEffect, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { formatBytes } from '../../lib/formatBytes';
import type { Source } from '../../lib/source';
import { useFileRead } from './fileRead';
import { setFileDocument } from './fileDocuments';
import { FileTabBar, TextDocument } from './TextDocument';
import './fileTab.css';

export type FilePaneProps = {
  id: string;
  source: Source;
  path: string;
  name: string;
  /** False once the connection the file came from has ended. */
  live: boolean;
  pin: () => void;
  /** A save under another name: the tab now shows that file. */
  renamed: (path: string) => void;
};

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="file-tab-notice">
      <Icon name="file" size={32} />
      <h3>{title}</h3>
      {children}
    </div>
  );
}

/** A file shown in a tab: the first bytes decide the view, not the name alone. */
export function FilePane({ id, source, path, name, live, pin, renamed }: FilePaneProps) {
  const { state, openLarge, chooseEncoding, chosenEncoding, reload, adopt } = useFileRead(
    source,
    path,
  );
  const file = state.status === 'done' ? state.file : null;
  const size = file ? formatBytes(file.size) : '';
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
          moved={(target) => {
            adopt(target);
            renamed(target);
          }}
        />
      )}
      {file?.kind === 'image' && (
        <>
          <FileTabBar path={path} />
          <div className="file-tab-image">
            {/* Only ever an <img>: an SVG cannot run scripts or fetch anything this way. */}
            <img src={`data:${file.mime};base64,${file.data}`} alt={name} />
          </div>
        </>
      )}
      {file?.kind === 'binary' && (
        <Notice title={tr('editor.filePane.thisIsABinaryFile')}>
          <p>
            {file.format} · {size}
          </p>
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
        </Notice>
      )}
    </section>
  );
}
