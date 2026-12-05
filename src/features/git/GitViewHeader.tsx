import { tr } from '../../lib/i18n';
import { isMenuKey, type MenuPoint } from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import { branchLabel } from './gitStatus';
import type { GitViewRepo } from './gitViewModel';

/** The branch and how far it is from its upstream, with the view's two small buttons. */
export function GitViewHeader({
  repo,
  refresh,
  more,
  switchBranch,
  branchMenu,
  busy,
}: {
  repo: GitViewRepo | null;
  refresh: () => void;
  more: (anchor: HTMLElement) => void;
  switchBranch: () => void;
  /** The current branch's menu, on a right click of its button. */
  branchMenu: (name: string, at: MenuPoint | HTMLElement) => void;
  busy: boolean;
}) {
  const upstream =
    repo?.upstream &&
    tr('git.gitViewHeader.aheadOfBehind', {
      upstream: repo.upstream,
      ahead: repo.ahead,
      behind: repo.behind,
    });
  return (
    <div className="git-view-head">
      <span className="git-view-branch-area">
        {repo && (
          <>
            <button
              type="button"
              className="git-view-branch"
              data-tip={tr('git.gitViewHeader.switchBranch', { root: repo.root })}
              disabled={busy}
              onClick={switchBranch}
              onContextMenu={(event) => {
                event.preventDefault();
                if (repo.branch) branchMenu(repo.branch, { x: event.clientX, y: event.clientY });
              }}
              onKeyDown={(event) => {
                if (!isMenuKey(event) || !repo.branch) return;
                event.preventDefault();
                branchMenu(repo.branch, event.currentTarget);
              }}
            >
              <Icon name="branch" size={14} />
              <span className="git-view-branch-name">{branchLabel({ ...repo, entries: [] })}</span>
              <span className="git-view-branch-chevron">
                <Icon name="chevron" size={10} />
              </span>
            </button>
            {repo.upstream && (
              <span className="git-view-sync" data-tip={upstream ?? undefined}>
                ↑{repo.ahead} ↓{repo.behind}
              </span>
            )}
          </>
        )}
      </span>
      <button
        type="button"
        className="git-view-tool"
        aria-label={tr('git.gitViewHeader.refreshGit')}
        data-tip={tr('git.gitViewHeader.refreshGitStatusAndHistory')}
        onClick={refresh}
      >
        <Icon name="refresh" size={14} />
      </button>
      <button
        type="button"
        className="git-view-tool"
        aria-label={tr('git.gitViewHeader.viewMoreGitDetails')}
        data-tip={tr('git.gitViewHeader.moreBranchesTagsStashForce')}
        onClick={(e) => more(e.currentTarget)}
      >
        <Icon name="more" size={14} />
      </button>
    </div>
  );
}
