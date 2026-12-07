import { tr } from '../../lib/i18n';
import { useTranslation } from '../../lib/i18n';
import { useSyncExternalStore } from 'react';
import { EndedCard } from '../../components/EndedCard';
import { FileOpenContext, type FileOpener } from '../../components/fileOpen';
import { FilePanel } from './FilePanel';
import { TerminalSession } from '../terminal/session';
/** An FTP or FTPS tab: the file panel alone. Its target and state are in the status bar. */
export function FtpPane({
  session,
  open,
  reconnect,
  close,
  edit,
}: {
  session: TerminalSession;
  open?: FileOpener;
  reconnect: () => void;
  close?: () => void;
  /** Edits the saved connection, offered when it could not be opened. */
  edit?: () => void;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const t = useTranslation();
  const detail = t.render(state.message);
  const ended = ['closed', 'error'].includes(state.status);
  return (
    <section
      className="ftp-pane"
      data-connection-id={session.connectionId}
      aria-label={tr('sftp.ftpPane.file', { name: session.profile.name })}
    >
      <div className="connection-message sr-only" role="status">
        {detail}
      </div>
      {ended && (
        <EndedCard
          message={detail}
          reconnect={reconnect}
          close={close}
          edit={edit}
          failed={session.neverConnected}
        />
      )}
      <FileOpenContext.Provider value={open ?? null}>
        <FilePanel session={session} />
      </FileOpenContext.Provider>
    </section>
  );
}
