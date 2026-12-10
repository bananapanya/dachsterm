import { tr } from '../../lib/i18n';
import { Icon } from '../../components/Icon';
import type { LocalTarget, TerminalSession } from '../terminal/session';
import { localTargetOf } from '../terminal/sessionKind';
import { FilePanel } from './FilePanel';
import { LocalFilePanel } from './LocalFilePanel';

/**
 * Chooses the sidebar's file view for the selected tab. FTP tabs show files in the tab itself.
 * With no tab at all, this PC's own files show, read through `pc`, one of its shells.
 */
export function SidebarFiles({
  session,
  pc,
  showConnections,
}: {
  session?: TerminalSession;
  pc?: LocalTarget;
  showConnections: () => void;
}) {
  const local = session && localTargetOf(session);
  if (session && local)
    return <LocalFilePanel key={session.connectionId} session={session} target={local} />;
  if (!session && pc) return <LocalFilePanel key={pc.id} target={pc} />;
  if (session?.kind === 'telnet' || session?.kind === 'serial')
    return (
      <div className="file-empty">
        <Icon name="folder" size={32} />
        <h3>{tr('sftp.sidebarFiles.noFilePanel')}</h3>
        <p>{tr('sftp.sidebarFiles.telnetSerialConnectionsDoNot')}</p>
        <button onClick={showConnections}>{tr('sftp.sidebarFiles.viewConnectionList')}</button>
      </div>
    );
  if (session?.kind === 'ftp')
    return (
      <div className="file-empty">
        <Icon name="folder" size={32} />
        <h3>{tr('sftp.sidebarFiles.fileTabInUse')}</h3>
        <p>{tr('sftp.sidebarFiles.filesForThisConnectionCan')}</p>
        <button onClick={showConnections}>{tr('sftp.sidebarFiles.viewConnectionList')}</button>
      </div>
    );
  // A pod tab has no files of its own (`sessionSource`).
  return (
    <FilePanel
      session={session?.kind === 'pod' ? undefined : session}
      showConnections={showConnections}
    />
  );
}
