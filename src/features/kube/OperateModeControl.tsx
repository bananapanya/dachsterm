import { tr } from '../../lib/i18n';
import { useState } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { errorText } from '../../lib/ipc';
import type { OperateControl } from './useOperateMode';
import './kubeActions.css';

/** Always on screen. Going to operate mode asks first; going back to read-only never needs to. */
export function OperateModeControl({
  control,
  context,
}: {
  control: OperateControl;
  context: string;
}) {
  const { mode, change } = control;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const apply = (on: boolean) => {
    setBusy(true);
    setError('');
    change(on)
      .then(() => setAsking(false))
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };

  const operating = mode === 'on';
  const switchable = operating || mode === 'off';
  return (
    <>
      <button
        type="button"
        className={operating ? 'kube-mode operating' : 'kube-mode'}
        disabled={!switchable || busy}
        title={
          operating
            ? tr('kube.operateModeControl.returnToViewMode')
            : mode === 'off'
              ? tr('kube.operateModeControl.enableOperationModeToControl')
              : tr('kube.operateModeControl.tabsMenuScreensOperateOnly')
        }
        onClick={() => (operating ? apply(false) : setAsking(true))}
      >
        {operating
          ? tr('kube.operateModeControl.operationMode')
          : tr('kube.operateModeControl.viewMode')}
      </button>
      {!asking && error && <em role="alert">{error}</em>}
      {asking && (
        <Dialog
          title={tr('kube.operateModeControl.enableOperationMode')}
          size="small"
          close={() => !busy && setAsking(false)}
        >
          <dl className="kube-action-facts">
            <dt>Context</dt>
            <dd>{context}</dd>
          </dl>
          <p className="kube-action-impact">
            {tr('kube.operateModeControl.allowPodDeletionRolloutRestart')}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button
              type="button"
              ref={defaultChoice}
              disabled={busy}
              onClick={() => setAsking(false)}
            >
              {tr('common.cancel')}
            </button>
            <button type="button" className="danger" disabled={busy} onClick={() => apply(true)}>
              {tr('kube.operateModeControl.enableOperationMode')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
