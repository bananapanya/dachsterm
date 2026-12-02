import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { formatBytes } from '../../../lib/formatBytes';
import { richText, tr } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { Source } from '../../../lib/source';
import { CodeEditor } from '../CodeEditor';
import { languageOf } from '../fileKinds';
import type { FileRead, ReadState } from '../fileRead';
import { setFileStatus } from '../fileStatus';
import { textFacts } from '../fileText';
import { Notice, Preview } from '../FileViews';
import { FileTabBar } from '../TextDocument';

type Options = { large: boolean; encoding: string | null };
const firstOptions: Options = { large: false, encoding: null };
/** The archives a tab lists. One inside another is not opened in place. */
const archiveName = /\.(zip|jar|war|tar|tar\.gz|tgz)$/i;

/** Reads one entry the way `useFileRead` reads a file, and again when the user changes how. */
function useEntryRead(source: Source, path: string, entry: string) {
  const [options, setOptions] = useState(firstOptions);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<ReadState>({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    call<FileRead>('archive_entry_read', { source, path, entry, options }).then(
      (file) => {
        if (alive) setState({ status: 'done', file, generation: 0 });
      },
      (e: unknown) => {
        if (alive) setState({ status: 'failed', message: errorText(e) });
      },
    );
    return () => {
      alive = false;
    };
  }, [source, path, entry, options, revision]);
  const change = (next: Partial<Options>) => {
    setState({ status: 'loading' });
    setOptions((old) => ({ ...old, ...next }));
  };
  return {
    state,
    openLarge: () => change({ large: true }),
    chooseEncoding: (encoding: string) => change({ encoding }),
    retry: () => {
      setState({ status: 'loading' });
      setRevision((value) => value + 1);
    },
  };
}

/** An entry's text, read-only. The status bar shows its encoding and can read it in another. */
function EntryText({
  id,
  file,
  entry,
  name,
  chooseEncoding,
}: {
  id: string;
  file: Extract<FileRead, { kind: 'text' }>;
  entry: string;
  name: string;
  chooseEncoding: (encoding: string) => void;
}) {
  const language = file.large ? 'plaintext' : languageOf(name);
  const facts = useMemo(() => textFacts(file.text), [file.text]);
  useEffect(() => {
    setFileStatus(id, { ...facts, encoding: file.encoding, language, chooseEncoding });
    return () => setFileStatus(id, null);
  }, [id, facts, file.encoding, language, chooseEncoding]);
  return (
    <>
      <FileTabBar path={entry} />
      {file.lossy && (
        <p className="file-tab-banner" role="alert">
          {tr('editor.archiveEntry.someBytesCannotBeRead')}
        </p>
      )}
      <div className="file-tab-body">
        <CodeEditor
          value={file.text}
          language={language}
          readOnly
          ariaLabel={tr('editor.textDocument.content', { name })}
        />
      </div>
    </>
  );
}

/** One entry of an archive, shown the way the same file would be in a tab of its own. */
export function ArchiveEntryView({
  id,
  source,
  path,
  entry,
  message,
  back,
  exportEntry,
}: {
  id: string;
  source: Source;
  /** The archive. */
  path: string;
  /** The entry's path inside it. */
  entry: string;
  /** What the last export or copy said. */
  message: { text: string; failed: boolean } | null;
  back: () => void;
  exportEntry: () => void;
}) {
  const { state, openLarge, chooseEncoding, retry } = useEntryRead(source, path, entry);
  const name = entry.slice(entry.lastIndexOf('/') + 1);
  const file = state.status === 'done' ? state.file : null;
  const size = file ? formatBytes(file.size) : '';
  const exportButton = <button onClick={exportEntry}>{tr('editor.archiveEntry.export')}</button>;
  // A notice has no bar of its own to name the entry, as the viewers do.
  const where = <p className="archive-entry-name">{entry}</p>;
  return (
    <div className="archive-entry" aria-label={tr('editor.archiveEntry.archiveEntry', { name })}>
      <div className="archive-entry-bar">
        <button className="archive-back" onClick={back}>
          <Icon name="arrow" size={12} />
          {tr('editor.archiveEntry.backToList')}
        </button>
        <span className="archive-entry-note">
          {tr('editor.archiveEntry.entryInsideArchiveReadOnly')}
        </span>
        <button className="preview-open" onClick={exportEntry}>
          {tr('editor.archiveEntry.export')}
        </button>
      </div>
      {message && (
        <p className="file-tab-banner" role={message.failed ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
      {state.status === 'loading' && (
        <div className="editor-loading" role="status">
          {tr('editor.archiveEntry.readingEntry')}
        </div>
      )}
      {state.status === 'failed' && (
        <Notice title={tr('editor.archiveEntry.cannotOpenEntry')}>
          {where}
          <p role="alert">{state.message}</p>
          <button onClick={retry}>{tr('editor.filePane.retry')}</button>
        </Notice>
      )}
      {file?.kind === 'text' && (
        <EntryText id={id} file={file} entry={entry} name={name} chooseEncoding={chooseEncoding} />
      )}
      {(file?.kind === 'image' || file?.kind === 'document') && (
        <Preview file={file} path={entry} name={name} open={null} />
      )}
      {(file?.kind === 'binary' || file?.kind === 'archive') && (
        <Notice title={tr('editor.filePane.thisIsABinaryFile')}>
          {where}
          <p>
            {file.format} · {size}
          </p>
          {archiveName.test(name) && <p>{tr('editor.archiveEntry.archivesInsideAnArchive')}</p>}
          {exportButton}
        </Notice>
      )}
      {file?.kind === 'large' && (
        <Notice title={tr('editor.filePane.fileIsTooLargeTo')}>
          {where}
          <p>{richText('editor.archiveEntry.textLargerThan2mib', { size })}</p>
          <button className="primary" onClick={openLarge}>
            {tr('editor.filePane.openInLargerView')}
          </button>
        </Notice>
      )}
      {file?.kind === 'tooLarge' && (
        <Notice title={tr('editor.archiveEntry.thisEntryCannotBeOpened')}>
          {where}
          <p>{richText('editor.archiveEntry.tabsCanOpenUpTo', { size })}</p>
          {exportButton}
        </Notice>
      )}
    </div>
  );
}
