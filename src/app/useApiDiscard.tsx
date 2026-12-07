import { useState } from 'react';
import { defaultChoice, Dialog } from '../components/Dialog';
import { tr } from '../lib/i18n';

export function useApiDiscard() {
  const [confirm, setConfirm] = useState<{
    title: string;
    finish: (discard: boolean) => void;
  } | null>(null);
  const finish = (discard: boolean) => {
    confirm?.finish(discard);
    setConfirm(null);
  };
  return {
    setConfirm,
    dialog: confirm && (
      <Dialog
        portal
        size="small"
        title={tr('api.discardTitle')}
        description={confirm.title}
        close={() => finish(false)}
      >
        <div className="form-actions">
          <button ref={defaultChoice} onClick={() => finish(false)}>
            {tr('common.cancel')}
          </button>
          <button onClick={() => finish(true)}>{tr('api.discard')}</button>
        </div>
      </Dialog>
    ),
  };
}
