import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { EditorHints } from '../../../lib/editorHints';
import { useApiEditors } from '../ApiEditors';
import { wireRequest, type RequestData, type Snapshot } from '../request/model';
import { variablesChanged } from './state';

const dynamic = {
  uuid: '$uuid',
  timestamp: '$timestamp',
  timestampMs: '$timestampMs',
  isoTimestamp: '$isoTimestamp',
  now: "$now 'yyyyMMddHHmmss'",
  seq: '$seq 6',
  randomInt: '$randomInt 1 100',
  randomString: '$randomString 8',
  randomHex: '$randomHex 16',
  randomPick: "$randomPick 'A' 'B'",
  base64: "$base64 '{{value}}'",
  sha256: "$sha256 '{{$body}}'",
  hmacSha256: "$hmacSha256 {{key}} '{{$body}}'",
  body: '$body',
} as const;
const sourceNames = [
  'global',
  'environment',
  'personal',
  'collection',
  'folder',
  'request',
  'preRequest',
  'runtime',
  'dynamic',
] as const;
type Source = (typeof sourceNames)[number];
type Preview = {
  names: string[];
  tokens: {
    start: number;
    end: number;
    expression: string;
    value: string;
    source: Source;
    error: string | null;
  }[];
};
type Props = ComponentProps<ReturnType<typeof useApiEditors>['CodeEditor']> & {
  root: string;
  path: string;
  environment: string | null;
  doc: RequestData;
  base: Snapshot;
};
export function TemplateEditor({ root, path, environment, doc, base, ...editor }: Props) {
  const t = useTranslation(),
    { CodeEditor } = useApiEditors();
  const [preview, setPreview] = useState<{ result: Preview; text: string } | null>(null);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const changed = () => refresh((v) => v + 1);
    window.addEventListener(variablesChanged, changed);
    return () => window.removeEventListener(variablesChanged, changed);
  }, []);
  const text = editor.value;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      try {
        // Missing path parameters are editable; preview resolves the text before dispatch.
        const request = wireRequest(doc, base, 'preview');
        const result = await call<Preview>('api_resolve_preview', {
          root,
          path,
          environment,
          request,
          text,
        });
        if (live) {
          setPreview({ result, text });
          setError('');
        }
      } catch (e) {
        if (live) {
          setPreview(null);
          setError(errorText(e));
        }
      }
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [root, path, environment, doc, base, text, revision]);
  const hints = useMemo<EditorHints>(
    () => ({
      text: preview?.text ?? '',
      ranges: (preview?.result.tokens ?? []).map((v) => ({
        start: v.start,
        end: v.end,
        invalid: !!v.error,
        detail:
          v.error ??
          [v.value, sourceNames.includes(v.source) ? t(`api.vars.${v.source}`) : v.source].join(
            ' · ',
          ),
      })),
      suggestions: [
        ...(preview?.result.names ?? []).map((label) => ({
          label,
          detail: t('api.vars.variable'),
        })),
        ...Object.entries(dynamic).map(([key, label]) => ({
          label,
          detail: t(`api.vars.dynamic.${key as keyof typeof dynamic}`),
        })),
      ],
    }),
    [preview, t],
  );
  return (
    <>
      <CodeEditor {...editor} hints={hints} />
      {error && text.includes('{{') && (
        <span role="alert" className="api-preview-error">
          {error}
        </span>
      )}
    </>
  );
}
