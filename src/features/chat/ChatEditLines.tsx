import { tr } from '../../lib/i18n';
import { useMemo } from 'react';
import { editLines } from './chatDiff';
import type { ChatEdit } from './chatState';

const signs = { same: ' ', del: '-', add: '+', gap: ' ' } as const;

/** How many lines an edit adds and takes away, beside the step that made it. */
export function EditCounts({ edit }: { edit: ChatEdit }) {
  const { added, removed } = useMemo(() => editLines(edit.before, edit.after), [edit]);
  return (
    <span className="chat-edit-counts">
      {added > 0 && <span className="add">+{added}</span>}
      {removed > 0 && <span className="del">−{removed}</span>}
    </span>
  );
}

/** A file edit as the lines that go and come, with the lines around them that stay. */
export function EditLines({ edit }: { edit: ChatEdit }) {
  const { lines } = useMemo(() => editLines(edit.before, edit.after), [edit]);
  return (
    <pre className="chat-diff" aria-label={tr('chat.chatApproval.changed', { path: edit.path })}>
      {lines.map((line, i) => (
        <span key={i} className={line.kind}>
          {line.kind === 'gap' ? line.text : `${signs[line.kind]} ${line.text}`}
        </span>
      ))}
    </pre>
  );
}
