import { useState } from 'react';
import { exampleFromResponse, publicExample } from './credentials';
import type { HttpResponse } from '../response/types';
import type { useRequest } from './useRequest';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
function ExampleDialog({
  value,
  change,
  close,
  save,
}: {
  value: string;
  change: (text: string) => void;
  close: () => void;
  save: () => void;
}) {
  const t = useTranslation();
  return (
    <Dialog
      portal
      className="api-example-dialog"
      title={t('api.request.example')}
      description={t('api.request.exampleHint')}
      close={close}
    >
      <label>
        {t('api.request.exampleBody')}
        <textarea
          rows={12}
          spellCheck={false}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <div className="form-actions">
        <button onClick={close}>{t('common.cancel')}</button>
        <button className="primary" onClick={save}>
          {t('common.add')}
        </button>
      </div>
    </Dialog>
  );
}

export function useResponseExample(
  request: ReturnType<typeof useRequest>,
  showDescription: () => void,
) {
  const [example, setExample] = useState<{ status: number; body: string } | null>(null);
  const headers = [...(request.draft?.headers ?? []), ...(request.base?.inheritedHeaders ?? [])];
  function capture(response: HttpResponse) {
    if (response.sensitive) return;
    setExample({
      status: response.status,
      body: exampleFromResponse(response, request.secret, headers),
    });
  }
  return {
    capture,
    dialog: example && (
      <ExampleDialog
        value={example.body}
        change={(body) => setExample({ ...example, body })}
        close={() => setExample(null)}
        save={() => {
          const saved = {
            status: example.status,
            body: publicExample(example.body, request.secret, headers),
          };
          request.edit((d) => ({ ...d, examples: [...(d.examples ?? []), saved] }));
          setExample(null);
          showDescription();
        }}
      />
    ),
  };
}
