import { useState, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { DocumentPreview } from './DocumentPreview';
import { documentFormats, isDocumentFormat } from './documentFormats';
import type { FileRead } from './fileRead';
import { ImageView } from './preview/ImageView';

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="file-tab-notice">
      <Icon name="file" size={32} />
      <h3>{title}</h3>
      {children}
    </div>
  );
}

type Shown = Extract<FileRead, { kind: 'image' | 'document' }>;

/** A picture or a document drawn in the tab. One that cannot be drawn says why instead. */
export function Preview({
  file,
  path,
  name,
  open,
}: {
  file: Shown;
  path: string;
  name: string;
  /** Hands the file to this computer's program for it, where that is possible. */
  open: (() => void) | null;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const unknown = file.kind === 'document' && !isDocumentFormat(file.format);
  if (failure !== null || unknown)
    return (
      <Notice title="미리 볼 수 없습니다">
        {file.kind === 'document' && isDocumentFormat(file.format) && (
          <p>{documentFormats[file.format]}</p>
        )}
        <p role="alert">{failure ?? '이 문서 형식은 미리보기를 지원하지 않습니다.'}</p>
        {open && <button onClick={open}>기본 프로그램으로 열기</button>}
      </Notice>
    );
  const actions = open && (
    <button type="button" className="preview-open" onClick={open}>
      기본 프로그램으로 열기
    </button>
  );
  if (file.kind === 'image')
    return (
      <ImageView
        source={`data:${file.mime};base64,${file.data}`}
        name={name}
        path={path}
        actions={actions}
        fail={setFailure}
      />
    );
  return (
    isDocumentFormat(file.format) && (
      <DocumentPreview
        format={file.format}
        data={file.data}
        path={path}
        name={name}
        actions={actions}
        fail={setFailure}
      />
    )
  );
}
