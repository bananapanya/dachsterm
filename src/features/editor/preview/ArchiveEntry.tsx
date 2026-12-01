import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { formatBytes } from '../../../lib/formatBytes';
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
          이 인코딩으로 읽을 수 없는 바이트가 있어 일부 글자가 깨져 보일 수 있습니다. 상태바에서
          인코딩을 바꿔 보세요.
        </p>
      )}
      <div className="file-tab-body">
        <CodeEditor value={file.text} language={language} readOnly ariaLabel={`${name} 내용`} />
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
  const exportButton = <button onClick={exportEntry}>내보내기…</button>;
  // A notice has no bar of its own to name the entry, as the viewers do.
  const where = <p className="archive-entry-name">{entry}</p>;
  return (
    <div className="archive-entry" aria-label={`압축 항목 ${name}`}>
      <div className="archive-entry-bar">
        <button className="archive-back" onClick={back}>
          <Icon name="arrow" size={12} />
          목록으로
        </button>
        <span className="archive-entry-note">압축 파일 안의 항목 · 읽기 전용</span>
        <button className="preview-open" onClick={exportEntry}>
          내보내기…
        </button>
      </div>
      {message && (
        <p className="file-tab-banner" role={message.failed ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
      {state.status === 'loading' && (
        <div className="editor-loading" role="status">
          항목을 읽는 중…
        </div>
      )}
      {state.status === 'failed' && (
        <Notice title="항목을 열 수 없습니다">
          {where}
          <p role="alert">{state.message}</p>
          <button onClick={retry}>다시 시도</button>
        </Notice>
      )}
      {file?.kind === 'text' && (
        <EntryText id={id} file={file} entry={entry} name={name} chooseEncoding={chooseEncoding} />
      )}
      {(file?.kind === 'image' || file?.kind === 'document') && (
        <Preview file={file} path={entry} name={name} open={null} />
      )}
      {(file?.kind === 'binary' || file?.kind === 'archive') && (
        <Notice title="바이너리 파일이라 열지 않았습니다">
          {where}
          <p>
            {file.format} · {size}
          </p>
          {archiveName.test(name) && (
            <p>압축 파일 안의 압축 파일은 여기서 열지 않습니다. 내보낸 뒤 여세요.</p>
          )}
          {exportButton}
        </Notice>
      )}
      {file?.kind === 'large' && (
        <Notice title="크기가 커서 바로 열지 않았습니다">
          {where}
          <p>{size} · 2MiB를 넘는 글은 구문 강조 없이 엽니다.</p>
          <button className="primary" onClick={openLarge}>
            크게 열기
          </button>
        </Notice>
      )}
      {file?.kind === 'tooLarge' && (
        <Notice title="이 항목은 탭에서 열 수 없습니다">
          {where}
          <p>{size} · 탭에서는 32MiB까지 열 수 있습니다. 내보내서 여세요.</p>
          {exportButton}
        </Notice>
      )}
    </div>
  );
}
