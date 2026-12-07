import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import MarkdownPreview from '../../../components/MarkdownPreview';
import './requestDescription.css';

export function RequestDescription({
  value,
  examples,
  change,
}: {
  value: string;
  examples?: object[];
  change: (value: string) => void;
}) {
  const t = useTranslation();
  const [preview, setPreview] = useState(() => !!value.trim());
  const responses = (examples ?? []).flatMap((item) => {
    if (!item || !('status' in item) || !('body' in item) || typeof item.body !== 'string')
      return [];
    if (typeof item.status !== 'number' && typeof item.status !== 'string') return [];
    const name = 'name' in item && typeof item.name === 'string' ? item.name : '';
    return [{ status: item.status, name, body: item.body }];
  });
  return (
    <section className="api-description" aria-label={t('api.request.docs')}>
      <header>
        <div role="group" aria-label={t('api.request.docs')}>
          <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
            {t('api.request.editDocs')}
          </button>
          <button
            type="button"
            aria-pressed={preview}
            disabled={!value.trim()}
            onClick={() => setPreview(true)}
          >
            {t('api.request.preview')}
          </button>
        </div>
        <span>Markdown</span>
      </header>
      {preview && value.trim() ? (
        <MarkdownPreview text={value} />
      ) : (
        <textarea
          className="api-description-input"
          aria-label={t('api.request.docs')}
          placeholder={t('api.request.docsHint')}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      )}
      {responses.length > 0 && (
        <section className="api-description-examples">
          <h3>
            {t('api.request.savedExamples')} ({responses.length})
          </h3>
          {responses.map((item, i) => (
            <details key={i}>
              <summary>
                HTTP {item.status}
                {item.name && ' · ' + item.name}
              </summary>
              <pre>{item.body}</pre>
            </details>
          ))}
        </section>
      )}
    </section>
  );
}
