import { tr } from '../../lib/i18n';
import { Icon } from '../../components/Icon';
import type { TerminalSession } from '../terminal/session';
import { FilePanel } from './FilePanel';
import { LocalFilePanel } from './LocalFilePanel';

/** Chooses the sidebar's file view for the selected tab. FTP tabs show files in the tab itself. */
export function SidebarFiles({
  session,
  showConnections,
}: {
  session?: TerminalSession;
  showConnections: () => void;
}) {
  if (session?.localTarget)
    return (
      <LocalFilePanel key={session.connectionId} session={session} target={session.localTarget} />
    );
  if (session?.kind === 'telnet' || session?.kind === 'serial')
    return (
      <div className="file-empty">
        <Icon name="folder" size={32} />
        <h3>{tr('sftp.sidebarFiles.noFilePanel')}</h3>
        <p>{tr('sftp.sidebarFiles.telnetSerialConnectionsDoNot')}</p>
      </div>
    );
  if (session && session.profile.protocol !== 'ssh')
    return (
      <div className="file-empty">
        <Icon name="folder" size={32} />
        <h3>{tr('sftp.sidebarFiles.fileTabInUse')}</h3>
        <p>{tr('sftp.sidebarFiles.filesForThisConnectionCan')}</p>
        <button onClick={showConnections}>{tr('sftp.sidebarFiles.viewConnectionList')}</button>
      </div>
    );
  return <FilePanel session={session?.podTerminal ? undefined : session} />;
}
