import { tr } from '../../lib/i18n';
import { useSyncExternalStore } from 'react';
import { inbandProgress, inbandQuestion, type InbandTransfer } from './inbandTransfer';
import './inband.css';

/**
 * A program on the server asks to move files through the terminal (CG.8). Nothing is accepted on
 * its own: the user picks the folder or the files, and can refuse or stop. Like the sign card it
 * takes no focus, so keys typed into the terminal cannot answer it.
 */
export function InbandCard({ transfer }: { transfer: InbandTransfer }) {
  const shown = useSyncExternalStore(transfer.subscribe, transfer.snapshot);
  if (!shown) return null;
  if (shown.stage === 'ask')
    return (
      <div
        className="trust-card inband-card"
        role="alertdialog"
        aria-label={tr('terminal.inbandCard.terminalFileTransfer')}
      >
        <h2>{tr('terminal.inbandCard.terminalFileTransfer')}</h2>
        <p>{inbandQuestion(shown)}</p>
        <div className="form-actions">
          <button onClick={() => transfer.answer('decline')}>
            {tr('terminal.inbandCard.reject')}
          </button>
          <button className="primary" onClick={() => transfer.answer('accept')}>
            {shown.direction === 'download'
              ? tr('terminal.inbandCard.selectFolderToSave')
              : tr('terminal.inbandCard.selectFileToSend')}
          </button>
        </div>
      </div>
    );
  const value = shown.total ? Math.min(shown.done, shown.total) : undefined;
  return (
    <div
      className="inband-progress"
      role="status"
      aria-label={tr('terminal.inbandCard.terminalFileTransferInProgress')}
    >
      <span>
        {shown.direction === 'download'
          ? tr('terminal.inbandCard.receiving')
          : tr('terminal.inbandCard.sending')}{' '}
        · {inbandProgress(shown)}
      </span>
      <progress max={shown.total || undefined} value={value} />
      <button onClick={() => transfer.answer('stop')}>{tr('common.cancel')}</button>
    </div>
  );
}
