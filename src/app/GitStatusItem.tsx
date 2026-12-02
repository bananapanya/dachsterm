import { richText, tr } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { gitSentence, gitStatusText, gitTooltip } from '../features/git/gitStatus';
import { useGitStatus } from '../features/git/useGitStatus';
import type { TerminalSession } from '../features/terminal/session';
import { useGitDisplay } from '../lib/gitDisplay';

const stopReasons = {
  get timeout() {
    return tr('app.gitStatusItem.timeout');
  },
  get tooLarge() {
    return tr('app.gitStatusItem.outputIsTooLarge');
  },
};

/**
 * The branch and change count of the folder the focused tab's shell is in (SSH, local, WSL). Shown only when
 * there is something to show: a repository, a stopped query, or a manual query's failure. With
 * automatic queries off, a small button asks once.
 *
 * Clicking a repository opens the Git view and also queries again, which is the only refresh left
 * when automatic queries are off. A detached window has no Git view, so there it only refreshes.
 */
export function GitStatusItem({
  session,
  showGit,
}: {
  session: TerminalSession;
  showGit?: () => void;
}) {
  const git = useGitStatus(session);
  const { detail, statusBar } = useGitDisplay();
  if (!git?.directory || !statusBar) return null;
  const { view, error, refresh } = git;
  const icon = <Icon name="branch" size={12} />;
  const item =
    view && 'repo' in view ? (
      <button
        type="button"
        className="status-git"
        title={tr('app.gitStatusItem.clickTo', {
          value1: gitTooltip(view.repo),
          value2: showGit ? tr('app.gitStatusItem.openGitView') : tr('app.gitStatusItem.refresh'),
        })}
        aria-label={`${gitSentence(view.repo)}. ${showGit ? tr('app.gitStatusItem.openGitView2') : tr('app.gitStatusItem.refresh2')}`}
        onClick={() => {
          showGit?.();
          refresh();
        }}
      >
        {icon}
        {gitStatusText(view.repo, detail)}
      </button>
    ) : view ? (
      <button
        type="button"
        className="status-git"
        title={tr('app.gitStatusItem.stoppedAutoCheckingGitStatus', {
          value1: stopReasons[view.stopped],
        })}
        onClick={refresh}
      >
        {richText('app.gitStatusItem.pauseGitFetch', { icon })}
      </button>
    ) : !git.auto ? (
      <button
        type="button"
        className="status-git"
        title={tr('app.gitStatusItem.checkGitStatus')}
        onClick={refresh}
      >
        {icon}
        Git
      </button>
    ) : null;
  return (
    <>
      {item}
      {error && (
        <span className="status-message" role="status" title={error}>
          Git · {error}
        </span>
      )}
    </>
  );
}
