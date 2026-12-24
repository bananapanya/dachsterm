import { tr } from '../../lib/i18n';
import { Icon } from '../../components/Icon';
import { modKey } from '../../lib/platform';
import { useGitDraft, type GitWrite } from './useGitWrite';
import './gitMessage.css';

/** The message and the commit button, the two write controls that are always shown. */
export function GitCommitBox({
  write,
  stagedCount,
  commit,
  more,
}: {
  write: GitWrite;
  stagedCount: number;
  commit: () => void;
  more: (anchor: HTMLElement) => void;
}) {
  const draft = useGitDraft(write);
  const { busy, setDraft } = write;
  const ready = !busy && stagedCount > 0 && !!draft.trim();
  const tip = busy
    ? tr('git.gitCommitBox.runningGitCommand')
    : !stagedCount
      ? tr('git.gitCommitBox.noStagedChanges')
      : !draft.trim()
        ? tr('git.gitCommitBox.enterCommitMessage')
        : tr('git.gitCommitBox.stagedFilesToCommit', {
            value1: stagedCount.toLocaleString(),
            value2: modKey('Enter'),
          });
  return (
    <div className="git-commit">
      <textarea
        className="git-message-input"
        aria-label={tr('git.gitCommitBox.commitMessage')}
        placeholder={tr('git.gitCommitBox.message', { value1: modKey('Enter') })}
        rows={2}
        spellCheck={false}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.key !== 'Enter' ||
            !(event.ctrlKey || event.metaKey)
          )
            return;
          event.preventDefault();
          if (ready) commit();
        }}
      />
      <div className="git-commit-actions">
        {/* On the wrapper: a disabled button gets no pointer events, and that is when it matters. */}
        <span className="git-commit-tip" data-tip={tip}>
          <button
            type="button"
            className="primary git-commit-button"
            disabled={!ready}
            onClick={commit}
          >
            <Icon name="check" size={14} />
            {tr('git.gitCommitBox.commit')}
          </button>
        </span>
        <button
          type="button"
          className="git-commit-more"
          aria-label={tr('git.gitCommitBox.viewCommit')}
          data-tip={tr('git.gitCommitBox.commitOptionsAmendPreviousCommit')}
          disabled={busy}
          onClick={(event) => more(event.currentTarget)}
        >
          <Icon name="chevron" size={12} />
        </button>
      </div>
    </div>
  );
}
