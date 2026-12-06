import type { EditorHints } from '../../lib/editorHints';

type Monaco = typeof import('monaco-editor');
type CodeEditor = import('monaco-editor').editor.IStandaloneCodeEditor;

export function applyHints(api: Monaco, editor: CodeEditor, hints: EditorHints) {
  const model = editor.getModel();
  if (!model) return;
  const markers = hints.text === model.getValue() ? hints.ranges : [];
  const decorations = editor.createDecorationsCollection(
    markers.map((marker) => ({
      range: api.Range.fromPositions(
        model.getPositionAt(marker.start),
        model.getPositionAt(marker.end),
      ),
      options: {
        inlineClassName: marker.invalid ? 'editor-variable-invalid' : 'editor-variable',
        hoverMessage: {
          value: marker.detail.replace(/[\\`*_{}[\]()<>~!|#]/g, '\\$&'),
          isTrusted: false,
        },
      },
    })),
  );
  const completion = api.languages.registerCompletionItemProvider(
    { pattern: model.uri.path, scheme: model.uri.scheme },
    {
      triggerCharacters: ['{', '$'],
      provideCompletionItems(current, position) {
        if (current !== model) return;
        const line = current.getLineContent(position.lineNumber);
        const match = line.slice(0, position.column - 1).match(/\{\{([^{}]*)$/);
        if (!match) return;
        const after = line.slice(position.column - 1);
        const end = after.match(/^[\w$-]*\}\}/u)?.[0].length ?? 0;
        const range = new api.Range(
          position.lineNumber,
          position.column - match[1].length,
          position.lineNumber,
          position.column + end,
        );
        return {
          suggestions: hints.suggestions.map((s) => ({
            label: s.label,
            detail: s.detail,
            insertText: s.label + '}}',
            range,
            kind: api.languages.CompletionItemKind.Variable,
          })),
        };
      },
    },
  );
  return () => {
    decorations.clear();
    completion.dispose();
  };
}

export function applyModelSchema(api: Monaco, editor: CodeEditor, schema: object) {
  const file = editor.getModel()?.uri.toString();
  if (!file) return;
  const uri = file + '.schema.json';
  const defaults = api.json.jsonDefaults;
  const set = (install: boolean) => {
    const options = defaults.diagnosticsOptions;
    const schemas = (options.schemas ?? []).filter((item) => item.uri !== uri);
    if (install) schemas.push({ uri, fileMatch: [file], schema });
    defaults.setDiagnosticsOptions({ ...options, schemas });
  };
  set(true);
  return () => set(false);
}
