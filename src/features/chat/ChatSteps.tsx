import { tr, useLocale } from '../../lib/i18n';
import { memo, useState, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { linesOf } from './chatDiff';
import { stepsSummary, type StepItem } from './chatRows';
import { toolLabel } from './chatTools';

/**
 * Steps folded into one line in the compact view (AC.14): how many there were, the one running
 * now, what the edits come to, and any that failed. It unfolds to the steps themselves.
 */
export const StepGroup = memo(function StepGroup({
  items,
  found,
  children,
}: {
  items: StepItem[];
  /** Finding shows one of these steps now. */
  found: boolean;
  /** The steps, drawn only when unfolded. */
  children: () => ReactNode;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const { count, failed, running, thinking, edits } = stepsSummary(items);
  const shown = open || found;
  const added = edits.reduce((n, edit) => n + linesOf(edit).added, 0);
  const removed = edits.reduce((n, edit) => n + linesOf(edit).removed, 0);
  const busy = !!running || thinking;
  return (
    <li className={`chat-step chat-steps${busy ? ' running' : failed ? ' failed' : ''}`}>
      <button
        type="button"
        className="chat-tool"
        aria-expanded={shown}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="chat-steps-chevron">
          <Icon name="chevron" size={12} />
        </span>
        <b>{count ? tr('chat.chatSteps.steps', { count }) : tr('chat.chatSteps.thoughts')}</b>
        {failed > 0 && (
          <span className="chat-steps-failed">{tr('chat.chatSteps.failed', { failed })}</span>
        )}
        {(added > 0 || removed > 0) && (
          <span className="chat-edit-counts">
            {added > 0 && <span className="add">+{added}</span>}
            {removed > 0 && <span className="del">−{removed}</span>}
          </span>
        )}
        {busy && (
          <span className="chat-tool-summary">
            {running
              ? `${toolLabel(running.name)} ${running.summary}`
              : tr('chat.chatPane.thinking')}
          </span>
        )}
      </button>
      {shown && <ol className="chat-steps-list">{children()}</ol>}
    </li>
  );
});
