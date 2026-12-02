import { useState, type KeyboardEvent } from 'react';
import { Dialog } from '../components/Dialog';
import { tr, useTranslation } from '../lib/i18n';
import { errorText } from '../lib/ipc';
import {
  cleanName,
  MAX_NAME,
  tunnelRoute,
  unsavedText,
  type Capture,
  type NamedWorkspaceEntry,
  type SavedTab,
} from './workspaceSnapshot';
import './namedWorkspaces.css';

/** Enter while a Korean syllable is being composed finishes the syllable, not the form. */
export const composingEnter = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
};

export const tabLine = (tab: SavedTab) => {
  const label =
    tab.kind === 'chat' ? tr('app.workspaceSaveDialog.chatLine', { label: tab.label }) : tab.label;
  return `${label}${tab.folder ? ` · ${tab.folder}` : ''}`;
};

/**
 * "Save the layout as a workspace": the name, what is kept and what is not, and the running saved
 * tunnels to start with it. A name in use asks once more before it is replaced.
 */
export function WorkspaceSaveDialog({
  capture,
  entries,
  initialName,
  save,
  close,
}: {
  capture: Capture;
  entries: readonly NamedWorkspaceEntry[];
  initialName: string;
  /** Saves over `replace` when given. Rejects with the reason it could not. */
  save: (name: string, replace: NamedWorkspaceEntry | null, tunnels: string[]) => Promise<void>;
  close: () => void;
}) {
  const t = useTranslation();
  const [name, setName] = useState(initialName);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tunnels, setTunnels] = useState(() => new Set(capture.tunnels.map((t) => t.config.id)));
  const clean = cleanName(name);
  const same = entries.find((e) => e.name === clean) ?? null;
  const unsaved = unsavedText(capture);
  const tooLong = [...clean].length > MAX_NAME;
  const submit = async () => {
    if (!capture.data || !clean || tooLong || busy) return;
    if (same && !confirm) return setConfirm(true);
    setBusy(true);
    try {
      await save(clean, same, [...tunnels]);
      close();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={t('app.workspaceSaveDialog.title')}
      size="medium"
      close={close}
      className="named-workspace"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && <p role="alert">{error}</p>}
        <label>
          {t('common.name')}
          <input
            value={name}
            autoFocus
            maxLength={200}
            onKeyDown={composingEnter}
            onChange={(e) => {
              setName(e.target.value);
              setConfirm(false);
              setError('');
            }}
          />
        </label>
        {tooLong && <p className="field-help">{t('app.workspaceSaveDialog.nameTooLong')}</p>}
        {capture.data ? (
          <section aria-label={t('app.workspaceSaveDialog.tabsToSave')}>
            <h3>{t('app.workspaceSaveDialog.tabsToSaveCount', { count: capture.tabs.length })}</h3>
            <ul className="named-workspace-list">
              {capture.tabs.map((tab, i) => (
                <li key={i}>{tabLine(tab)}</li>
              ))}
            </ul>
          </section>
        ) : (
          <p role="alert">{t('app.workspaceSnapshot.nothingToSave')}</p>
        )}
        {unsaved && (
          <p className="field-help">{t('app.workspaceSaveDialog.onlyTerminals', { unsaved })}</p>
        )}
        {capture.tunnels.length > 0 && (
          <fieldset>
            <legend>{t('app.workspaceSaveDialog.tunnels')}</legend>
            {capture.tunnels.map(({ config, label }) => (
              <label className="checkbox" key={config.id}>
                <input
                  type="checkbox"
                  checked={tunnels.has(config.id)}
                  onChange={(e) => {
                    const next = new Set(tunnels);
                    if (e.target.checked) next.add(config.id);
                    else next.delete(config.id);
                    setTunnels(next);
                  }}
                />
                {label} · {tunnelRoute(config)}
              </label>
            ))}
          </fieldset>
        )}
        {capture.autoStart.length > 0 && (
          <p className="field-help">
            {t('app.workspaceSaveDialog.autoStart', {
              names: capture.autoStart.map((c) => c.label).join(', '),
            })}
          </p>
        )}
        <p className="field-help">{t('app.workspaceSaveDialog.noSecrets')}</p>
        {same && confirm && <p role="alert">{t('app.workspaceSaveDialog.sameName')}</p>}
        <div className="form-actions">
          <button type="button" onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="primary" disabled={!capture.data || !clean || tooLong || busy}>
            {same && confirm ? t('app.workspaceSaveDialog.overwrite') : t('common.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
