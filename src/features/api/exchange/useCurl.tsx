import { useState, type ClipboardEvent } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { errorText } from '../../../lib/ipc';
import type { RequestData } from '../request/model';
import { isCurl, parseCurl } from './curl';

export function useCurlPaste(apply: (doc: RequestData) => void) {
  const t = useTranslation();
  const [parsed, setParsed] = useState<ReturnType<typeof parseCurl> | null>(null);
  const [error, setError] = useState('');
  function paste(event: ClipboardEvent) {
    const text = event.clipboardData.getData('text/plain');
    if (!isCurl(text)) return;
    event.stopPropagation();
    event.preventDefault();
    try {
      setParsed(parseCurl(text));
    } catch (e) {
      setError(errorText(e));
    }
  }
  const close = () => {
    setParsed(null);
    setError('');
  };
  const dialog = (parsed || error) && (
    <Dialog portal title={t('api.exchange.replace')} close={close}>
      {error && <p role="alert">{error}</p>}
      {parsed && (
        <>
          <p>
            {parsed.document.method} {parsed.document.url}
          </p>
          {!!parsed.issues.length && (
            <p>
              {t('api.exchange.issueSecret')} · {parsed.issues.join(', ')}
            </p>
          )}
          {!!parsed.omitted.length && (
            <p>
              {t('api.exchange.unsupported')} · {parsed.omitted.join(', ')}
            </p>
          )}
        </>
      )}
      <div className="form-actions">
        <button onClick={close}>{t('common.cancel')}</button>
        {parsed && (
          <button
            className="primary"
            onClick={() => {
              apply(parsed.document);
              close();
            }}
          >
            {t('api.exchange.apply')}
          </button>
        )}
      </div>
    </Dialog>
  );
  return { paste, dialog, fail: () => setError(t('api.copyFailed')) };
}
