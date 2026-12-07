import { getLocale, richText, tr } from '../../lib/i18n';
import { commitMessage, fileTotals, relativeTime } from './commitCard';
import type { DetailState } from './useCommitGraph';

/** Who, when, the message and the size of a commit, at the top of both commit cards. */
export function CommitCardHead({
  commit,
  subject,
  state,
}: {
  commit: { author: string; time: number };
  /** Shown until the rest of the message arrives. */
  subject: string;
  state: DetailState | undefined;
}) {
  const detail = state?.kind === 'ready' ? state.detail : null;
  const { body, coAuthors } = commitMessage(detail?.message ?? subject);
  const totals = detail && detail.files.length > 0 ? fileTotals(detail.files) : null;
  const when = new Date(commit.time * 1000).toLocaleString(getLocale());
  return (
    <>
      <p className="git-commit-card-who">
        <strong>{commit.author}</strong>
        <span>
          {relativeTime(commit.time)} ({when})
        </span>
      </p>
      {coAuthors.map((name) => (
        <p key={name} className="git-commit-card-co">
          {name} <span>{tr('git.commitHoverCard.coAuthor')}</span>
        </p>
      ))}
      <p className="git-commit-card-message">{body}</p>
      {totals && (
        <p className="git-commit-card-stat">
          {richText('git.commitHoverCard.fileChanged', { value1: totals.files.toLocaleString() })}
          <span data-change="added"> +{totals.added.toLocaleString()}</span>
          <span data-change="deleted"> −{totals.removed.toLocaleString()}</span>
          {detail?.truncated && tr('git.commitHoverCard.partial')}
        </p>
      )}
    </>
  );
}
