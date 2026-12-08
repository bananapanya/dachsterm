import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import type { LocalCatalog, LocalTarget } from '../features/terminal/session';
import { useTranslation } from '../lib/i18n';
import { desktop } from '../lib/ipc';
import { isMac } from '../lib/platform';

/** Opens a shell of this computer without a saved connection: PowerShell, WSL or the login shell. */
export function LocalPicker({
  catalog,
  loading,
  open,
  refresh,
  close,
}: {
  catalog: LocalCatalog;
  loading: boolean;
  open: (target: LocalTarget) => void;
  refresh: () => void;
  close: () => void;
}) {
  const t = useTranslation();
  return (
    <Dialog
      title={t('welcome.local')}
      description={t(isMac ? 'app.app.opensAShellOnThisMac' : 'app.app.opensAShellOnThis')}
      size="small"
      close={close}
    >
      {loading && <p role="status">{t('app.app.searchingForShellOnThis')}</p>}
      {!desktop && (
        <p className="dialog-empty">{t('app.app.automaticallyDetectsPowershellWslOr')}</p>
      )}
      <div className="local-picker">
        {catalog.targets.map((target) => (
          <button key={target.id} onClick={() => open(target)}>
            <Icon name="terminal" size={16} />
            <strong>{target.name}</strong>
            <span>
              {t(target.kind === 'wsl' ? 'app.app.wslDistribution' : 'app.app.localShell')}
            </span>
          </button>
        ))}
      </div>
      {catalog.warning && <p role="alert">{catalog.warning}</p>}
      {!loading && desktop && !catalog.targets.length && (
        <p className="dialog-empty">{t('app.app.noShellFoundCheckInstallation')}</p>
      )}
      <div className="form-actions">
        <button className="start" disabled={!desktop || loading} onClick={refresh}>
          <Icon name="refresh" size={14} />
          {t('tree.refresh')}
        </button>
        <button onClick={close}>{t('common.close')}</button>
      </div>
    </Dialog>
  );
}
