import { Icon } from '../../components/Icon';
import { tr } from '../../lib/i18n';
import { requestSettings } from '../../lib/settingsRequest';

export function GitViewEmpty({
  title,
  text,
  retry,
  showConnections,
  settings,
}: {
  title: string;
  text?: string;
  retry?: () => void;
  showConnections?: () => void;
  settings?: boolean;
}) {
  return (
    <div className="file-empty">
      {showConnections && <Icon name="branch" size={32} />}
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {(settings || retry) && (
        <div className="git-empty-actions">
          {retry && (
            <button type="button" onClick={retry}>
              {tr('git.gitView.reload')}
            </button>
          )}
          {settings && (
            <button
              type="button"
              className="link-button"
              onClick={() => requestSettings({ section: 'git' })}
            >
              {tr('git.gitView.settingsGit')}
            </button>
          )}
        </div>
      )}
      {showConnections && (
        <button type="button" onClick={showConnections}>
          {tr('sftp.sidebarFiles.viewConnectionList')}
        </button>
      )}
    </div>
  );
}
