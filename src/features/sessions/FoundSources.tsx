import { tr } from '../../lib/i18n';
import { useTranslation } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { call, desktop, errorText } from '../../lib/ipc';
import { requestSettings, type ImportSource } from '../../lib/settingsRequest';
import {
  dismissOffer,
  foundText,
  importable,
  inFile,
  offerDismissed,
  previewable,
  type Found,
} from './localImport';
import './transfer.css';

/** Looks for other programs' sessions on this PC once, and again on `refresh`. */
function useFound(enabled: boolean) {
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    call<Found[]>('config_detect').then(
      (list) => {
        if (!live) return;
        setFound(list);
        setError('');
      },
      (e) => {
        if (!live) return;
        setFound([]);
        setError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [enabled, round]);
  return { found, error, refresh: () => setRound((n) => n + 1) };
}

/**
 * The empty connection list's offer to bring in sessions found on this PC. It shows only when
 * something was found, and stays away once dismissed.
 */
export function ImportOffer() {
  const t = useTranslation();
  const [hidden, setHidden] = useState(offerDismissed);
  const { found } = useFound(desktop && !hidden);
  const usable = (found ?? []).filter(importable);
  if (hidden || !usable.length) return null;
  return (
    <div className="import-offer" role="group" aria-label={t('tree.foundTitle')}>
      <p>{t('tree.foundHelp')}</p>
      {usable.map((f) => (
        <button
          key={f.source}
          className="link-button"
          title={f.place}
          onClick={() => requestSettings({ section: 'transfer', importFrom: f.source })}
        >
          {t('tree.importFound', { source: foundText(f, t) })}
        </button>
      ))}
      <button
        className="link-button import-offer-dismiss"
        onClick={() => {
          dismissOffer();
          setHidden(true);
        }}
      >
        {t('tree.dismiss')}
      </button>
    </div>
  );
}

/**
 * The import settings' list of sources found on this PC, each opening its preview. A source kept
 * in a file can also be read from another file of the same kind, picked in the system dialog.
 */
export function FoundList({
  busy,
  preview,
  pick,
}: {
  busy: boolean;
  preview: (source: ImportSource) => void;
  pick: (like: ImportSource) => void;
}) {
  const { found, error, refresh } = useFound(desktop);
  if (!desktop) return null;
  return (
    <fieldset className="found-sources">
      <legend>{tr('sessions.foundSources.settingsFoundOnThisPc')}</legend>
      {found === null ? (
        <p className="muted">{tr('sessions.foundSources.searching')}</p>
      ) : found.length ? (
        found.map((f) => (
          <div className="found-source" key={f.source}>
            <span>
              {foundText(f)}
              <small>{f.problem ?? f.place}</small>
            </span>
            <div className="found-source-actions">
              {inFile(f.source) && (
                <button
                  disabled={busy}
                  title={tr('sessions.foundSources.selectAFileOfThe')}
                  onClick={() => pick(f.source)}
                >
                  {tr('sessions.foundSources.anotherFile')}
                </button>
              )}
              <button disabled={busy || !previewable(f)} onClick={() => preview(f.source)}>
                {tr('sessions.foundSources.preview')}
              </button>
            </div>
          </div>
        ))
      ) : (
        <p className="muted">{tr('sessions.foundSources.couldNotFindTheSession')}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="link-button" disabled={busy} onClick={refresh}>
        {tr('sessions.foundSources.findAgain')}
      </button>
    </fieldset>
  );
}
