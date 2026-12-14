import { onLocaleChange, tr } from '../../lib/i18n';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Source } from '../../lib/source';
import { CodeEditor, DiffEditor } from './CodeEditor';
import { ConflictCard } from './ConflictCard';
import type { EditorAddons } from '../../lib/editorLines';
import type { EditorHandle, Indent, LineBreak } from './editorTypes';
import { ConfirmDialog, SaveAsDialog } from './FileDialogs';
import { setFileDocument } from './fileDocuments';
import { hasLineRequest, onLineRequest, takeLine } from './lineRequests';
import { isJson, isMarkdown, languageOf } from './fileKinds';
import type { FileRead } from './fileRead';
import { readCurrentText, useFileSave, type ServerText } from './fileSave';
import { SaveBanners } from './SaveBanners';
import { setFileStatus } from './fileStatus';
import { prettyJson, textFacts } from './fileText';

const MarkdownPreview = lazy(() => import('../../components/MarkdownPreview'));

export type TextFile = Extract<FileRead, { kind: 'text' }>;

export function ViewSwitch<T extends string>({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  change: (value: T) => void;
}) {
  return (
    <div className="file-tab-switch" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button key={option} aria-pressed={value === option} onClick={() => change(option)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function buildMarkdownViews() {
  return [
    ['rendered', tr('editor.textDocument.preview')],
    ['source', tr('editor.textDocument.original')],
  ] as const;
}
let markdownViews = buildMarkdownViews();
onLocaleChange(() => {
  markdownViews = buildMarkdownViews();
});
function buildJsonViews() {
  return [
    ['source', tr('editor.textDocument.original')],
    ['rendered', tr('editor.textDocument.viewSummary')],
  ] as const;
}
let jsonViews = buildJsonViews();
onLocaleChange(() => {
  jsonViews = buildJsonViews();
});

export function FileTabBar({ path, children }: { path: string; children?: ReactNode }) {
  return (
    <div className="file-tab-bar">
      <span className="file-tab-path" title={path}>
        {path}
      </span>
      {children}
    </div>
  );
}

type Discarding = { run: () => void };

/** One read of a text file: its views, its unsaved edits and saving them. */
export function TextDocument({
  id,
  file,
  source,
  path,
  name,
  live,
  chosenEncoding,
  chooseEncoding,
  reread,
  pin,
  moved,
  addons,
}: {
  id: string;
  file: TextFile;
  source: Source;
  path: string;
  name: string;
  live: boolean;
  chosenEncoding: string | null;
  chooseEncoding: (encoding: string) => void;
  reread: () => void;
  /** The first edit keeps the tab, as a preview would be replaced by the next file opened. */
  pin: () => void;
  moved: (path: string) => void;
  addons?: EditorAddons;
}) {
  const markdown = isMarkdown(name) && !file.large;
  const json = isJson(name) && !file.large;
  // A file opened at a line, as from a content search, starts on its source.
  const [view, setView] = useState<'source' | 'rendered'>(() =>
    markdown && !hasLineRequest(id) ? 'rendered' : 'source',
  );
  // The editor mounts on first use and then stays, hidden, so the rendered view keeps its undo.
  const [sourceOpened, setSourceOpened] = useState(() => !markdown || hasLineRequest(id));
  const [renderedText, setRenderedText] = useState(file.text);
  const editor = useRef<EditorHandle | null>(null);
  const [handle, setHandle] = useState<EditorHandle | null>(null);
  const ready = handle !== null;
  const [saves, setSaves] = useState(0);
  const [edited, setEdited] = useState(false);
  const [facts, setFacts] = useState(() => textFacts(file.text));
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [discarding, setDiscarding] = useState<Discarding | null>(null);
  const [comparison, setComparison] = useState<{ server: ServerText; mine: string } | null>(null);
  const editable = live && !file.lossy && !file.large;
  const saving = useFileSave({
    source,
    path,
    encoding: file.encoding,
    hash: file.hash,
    editor,
    moved,
    saved: () => setSaves((count) => count + 1),
  });
  const { conflict } = saving;
  const dirty = edited || saving.saving;

  const pretty = useMemo(
    () => (json && view === 'rendered' ? prettyJson(renderedText) : null),
    [json, view, renderedText],
  );
  const untidy = json && view === 'rendered' && pretty === null;
  const language = file.large ? 'plaintext' : languageOf(name);
  const showRendered = view === 'rendered' && !untidy;

  const save = async () => {
    if (!editable) return 'failed' as const;
    if (!dirty) return 'saved' as const;
    const outcome = await saving.save();
    if (outcome === 'saved' && editor.current) setFacts(textFacts(editor.current.getValue()));
    return outcome;
  };
  const latest = useRef({ save, reload: () => {} });
  const guardDiscard = (run: () => void) => {
    if (dirty) setDiscarding({ run });
    else run();
  };
  const reload = () => guardDiscard(reread);
  useEffect(() => {
    latest.current = { save, reload };
  });
  useEffect(() => {
    setFileDocument(id, {
      dirty,
      canSave: editable,
      save: () => latest.current.save(),
      saveAs: () => {
        if (editable) setSaveAsOpen(true);
      },
      reload: () => latest.current.reload(),
    });
  }, [id, dirty, editable]);
  useEffect(() => () => setFileDocument(id, null), [id]);
  // A line asked for is shown once the editor is ready. A rendered view has no lines, so a request
  // that comes to one turns the tab to its source first.
  useEffect(() => {
    const reveal = () => {
      const line = ready && view === 'source' ? takeLine(id) : undefined;
      if (line) editor.current?.revealLine(line);
    };
    reveal();
    return onLineRequest(id, () => {
      if (view === 'source') return reveal();
      setSourceOpened(true);
      setView('source');
    });
  }, [id, ready, view]);

  const editing = editable && ready;
  useEffect(() => {
    const refreshFacts = () => {
      if (editor.current) setFacts(textFacts(editor.current.getValue()));
    };
    setFileStatus(id, {
      ...facts,
      encoding: file.encoding,
      language,
      chooseEncoding: (encoding) => {
        if (dirty) setDiscarding({ run: () => chooseEncoding(encoding) });
        else chooseEncoding(encoding);
      },
      setLineBreak: editing
        ? (lineBreak: LineBreak) => {
            editor.current?.setLineBreak(lineBreak);
            refreshFacts();
          }
        : undefined,
      setIndent: editing
        ? (indent: Indent) => {
            void editor.current?.setIndent(indent).then(refreshFacts);
          }
        : undefined,
    });
    return () => setFileStatus(id, null);
  }, [id, file.encoding, language, facts, chooseEncoding, editing, dirty]);

  const changeView = (next: 'source' | 'rendered') => {
    if (next === 'source') setSourceOpened(true);
    else setRenderedText(editor.current?.getValue() ?? renderedText);
    setView(next);
  };
  const toggleComparison = () => {
    if (comparison) {
      setComparison(null);
      return;
    }
    if (!conflict) return;
    const mine = editor.current?.getValue() ?? file.text;
    void readCurrentText(source, conflict.path, chosenEncoding).then((server) =>
      setComparison({ server, mine }),
    );
  };
  return (
    <>
      <FileTabBar path={path}>
        {markdown && (
          <ViewSwitch
            label={tr('editor.textDocument.viewMode')}
            value={view}
            options={markdownViews}
            change={changeView}
          />
        )}
        {json && (
          <ViewSwitch
            label={tr('editor.textDocument.viewMode')}
            value={view}
            options={jsonViews}
            change={changeView}
          />
        )}
      </FileTabBar>
      {file.lossy && (
        <p className="file-tab-banner" role="alert">
          {tr('editor.textDocument.someBytesCannotBeRepresented')}
        </p>
      )}
      {file.large && (
        <p className="file-tab-banner" role="status">
          {tr('editor.textDocument.largeFileOpenedInRead')}
        </p>
      )}
      {untidy && (
        <p className="file-tab-banner" role="status">
          {tr('editor.textDocument.cannotSummarizeDueToNot')}
        </p>
      )}
      <SaveBanners saving={saving} mixedLineBreaks={editable && facts.eol === '혼합'} />
      {conflict && (
        <ConflictCard
          key={conflict.path + conflict.hash}
          conflict={conflict}
          busy={saving.saving}
          comparing={comparison !== null}
          overwrite={() => {
            setComparison(null);
            void saving.overwrite(conflict);
          }}
          compare={toggleComparison}
          cancel={() => {
            setComparison(null);
            saving.dismissConflict();
          }}
        />
      )}
      {comparison?.server.kind === 'none' && (
        <p className="file-tab-banner" role="alert">
          {comparison.server.message}
        </p>
      )}
      {comparison?.server.kind === 'text' ? (
        <>
          <div className="file-diff-labels">
            <span>{tr('editor.textDocument.serverContent')}</span>
            <span>{tr('editor.textDocument.currentEdit')}</span>
          </div>
          <div className="file-tab-body">
            <DiffEditor
              original={comparison.server.text}
              modified={comparison.mine}
              language={language}
              layout="split"
              readOnly
              ariaLabel={tr('editor.textDocument.compareWithServerContent', { name })}
            />
          </div>
        </>
      ) : (
        showRendered && (
          <div className="file-tab-body">
            {markdown ? (
              <Suspense
                fallback={
                  <p className="editor-loading">{tr('editor.textDocument.previewPreparing')}</p>
                }
              >
                <MarkdownPreview text={renderedText} />
              </Suspense>
            ) : (
              <CodeEditor
                value={pretty ?? renderedText}
                language={language}
                readOnly
                ariaLabel={tr('editor.textDocument.viewSummaryIn', { name })}
              />
            )}
          </div>
        )
      )}
      {sourceOpened && (
        <div className="file-tab-body" hidden={showRendered || comparison?.server.kind === 'text'}>
          <CodeEditor
            value={file.text}
            language={language}
            readOnly={!editable}
            ariaLabel={tr('editor.textDocument.content', { name })}
            onReady={(next) => {
              editor.current = next;
              setHandle(next);
            }}
            onDirtyChange={(next) => {
              setEdited(next);
              if (next) pin();
            }}
            onSave={() => void save()}
          />
        </div>
      )}
      {handle && addons?.({ id, editor: handle, source, path, encoding: file.encoding, saves })}
      {saveAsOpen && (
        <SaveAsDialog
          path={path}
          close={() => setSaveAsOpen(false)}
          submit={(target) => {
            setSaveAsOpen(false);
            void saving.saveAs(target).then((outcome) => {
              if (outcome === 'saved' && editor.current) {
                setFacts(textFacts(editor.current.getValue()));
              }
            });
          }}
        />
      )}
      {discarding && (
        <ConfirmDialog
          title={tr('editor.textDocument.discardUnsavedContent')}
          action={tr('editor.textDocument.discardAndReload')}
          cancel={() => setDiscarding(null)}
          confirm={() => {
            setDiscarding(null);
            discarding.run();
          }}
        >
          <p>{tr('editor.textDocument.reloadingTheFileWillLose')}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
