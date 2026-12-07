import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { useApiEditors } from '../ApiEditors';
import { EditorFontSize } from '../EditorFontSize';
import { formatBody } from '../request/formatBody';

export function MockReplyBody({
  tabs,
  value,
  readOnly,
  change,
}: {
  tabs: ReactNode;
  value: string;
  readOnly: boolean;
  change(value: string): void;
}) {
  const t = useTranslation();
  const { CodeEditor } = useApiEditors();
  const handle = useRef<{ getValue(): string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const first = value.trimStart()[0];
  const language = first === '<' ? 'xml' : first === '{' || first === '[' ? 'json' : 'plaintext';
  function format() {
    if (language === 'plaintext') return;
    try {
      change(formatBody(language, value));
      setInvalid(false);
    } catch {
      setInvalid(true);
    }
  }
  return (
    <div className="api-mock-body">
      <div className="api-mock-body-tools">
        {tabs}
        {language !== 'plaintext' && (
          <button disabled={readOnly} onClick={format}>
            {t('api.request.format')}
          </button>
        )}
        <EditorFontSize />
      </div>
      {invalid && <p role="alert">{t('api.request.formatInvalid')}</p>}
      <div className="api-mock-body-editor">
        <CodeEditor
          value={value}
          language={language}
          readOnly={readOnly}
          ariaLabel={t('api.mock.responseBody')}
          onReady={(editor) => {
            handle.current = editor;
          }}
          onChange={() => {
            const text = handle.current?.getValue();
            if (text !== undefined && text !== value) {
              setInvalid(false);
              change(text);
            }
          }}
        />
      </div>
    </div>
  );
}
