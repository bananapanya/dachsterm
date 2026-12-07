import { useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { variablesChanged } from './state';

export function SequenceReset({ root, close }: { root: string; close: () => void }) {
  const t = useTranslation(),
    [key, setKey] = useState(''),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState('');
  return (
    <Dialog
      portal
      size="small"
      close={() => {
        if (!busy) close();
      }}
      title={t('api.vars.resetSeq')}
      description={t('api.vars.seqHint')}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          void call('api_sequence_reset', { root, key }).then(
            () => {
              window.dispatchEvent(new Event(variablesChanged));
              close();
            },
            (err) => {
              setProblem(errorText(err));
              setBusy(false);
            },
          );
        }}
      >
        <label>
          {t('api.vars.seqKey')}
          <input
            value={key}
            placeholder={t('api.vars.defaultSeq')}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        {problem && <p role="alert">{problem}</p>}
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={close}>
            {t('common.cancel')}
          </button>
          <button disabled={busy}>{t('api.vars.resetSeq')}</button>
        </div>
      </form>
    </Dialog>
  );
}
