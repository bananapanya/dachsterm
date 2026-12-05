import { tr } from '../../lib/i18n';
import type { Source } from '../../lib/source';
import { usePublishConflictRepo } from './gitConflictStore';
import { conflictCount, progressText } from './gitIntegrate';
import type { GitViewRepo } from './gitViewModel';
import type { GitDialogRequest } from './gitWrite';
import type { GitWrite } from './useGitWrite';
import './gitIntegrate.css';

/**
 * The line at the top of the Git view while a merge, rebase, cherry-pick or revert is stopped part
 * way (GV.6). It is there only then. A continue for anything but a rebase commits with the commit
 * box's message when there is one, and with Git's own otherwise.
 */
export function GitProgressLine({
  repo,
  source,
  write,
  ask,
}: {
  repo: GitViewRepo;
  source: Source | null | undefined;
  write: GitWrite;
  ask: (request: GitDialogRequest) => void;
}) {
  usePublishConflictRepo(source, repo.root, repo.progress);
  const progress = repo.progress;
  if (!progress) return null;
  const { operation, theirs } = progress;
  const conflicts = conflictCount(repo);
  const proceed = async () => {
    if (conflicts) {
      write.note(tr('git.gitIntegrate.continueBlocked'));
      return;
    }
    const message = operation === 'rebase' ? '' : write.draft;
    const action = { kind: 'sequence', operation, step: 'continue', message } as const;
    if ((await write.apply(action)) && message) write.setDraft('');
  };
  return (
    <div className="git-progress" role="group" aria-label={tr('git.gitIntegrate.progressLabel')}>
      <span className="git-progress-text">{progressText(progress, conflicts)}</span>
      <button
        type="button"
        className="git-progress-button"
        aria-disabled={conflicts > 0 || undefined}
        data-tip={conflicts ? tr('git.gitIntegrate.continueBlocked') : undefined}
        disabled={write.busy}
        onClick={() => void proceed()}
      >
        {tr('git.gitIntegrate.continue')}
      </button>
      {operation === 'rebase' && (
        <button
          type="button"
          className="git-progress-button"
          disabled={write.busy}
          onClick={() => ask({ kind: 'sequence', operation, step: 'skip', theirs })}
        >
          {tr('git.gitIntegrate.skip')}
        </button>
      )}
      <button
        type="button"
        className="git-progress-button"
        data-danger=""
        disabled={write.busy}
        onClick={() => ask({ kind: 'sequence', operation, step: 'abort', theirs })}
      >
        {tr('git.gitIntegrate.abort')}
      </button>
    </div>
  );
}
