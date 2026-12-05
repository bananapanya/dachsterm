import { useEffect, useState } from 'react';
import { richText, tr } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';
import { refLabel, type DiffBase, type DiffFile } from './gitDiff';
import {
  editedFile,
  editedWithin,
  isCommitHash,
  sessionPathStyle,
  type ReviewSession,
  type SessionChanges,
} from './sessionScope';
import type { Loaded, ReviewData } from './useReviewData';

/** The base choices of a review opened on two revisions, and on an agent session's start. */
const COMPARED = '@compare';
const SESSION = '@session';

function baseValue(base: DiffBase) {
  if (base.kind === 'branch') return base.ref;
  if (base.kind === 'refs') return COMPARED;
  return base.kind === 'commit' ? SESSION : '';
}

/**
 * The scope of a review the agent monitor opened for one session (AW.5). A Claude Code session's
 * edited files narrow the list while the scope is on, read again on each refresh. A Codex session
 * names no files, so the commit it started at becomes a base instead, chosen when it is known.
 */
export function useSessionScope(session: ReviewSession | undefined) {
  const [on, setOn] = useState(!!session);
  const [round, setRound] = useState(0);
  const [read, setRead] = useState<{ ticket: string; changes: Loaded<SessionChanges> } | null>(
    null,
  );
  // A Codex session's commit does not change: it is read once, whether the scope is on or not.
  const codex = session?.program === 'codex';
  const wanted = !!session && (codex || on);
  const ticket = session ? JSON.stringify([session, codex ? 0 : round]) : '';
  useEffect(() => {
    if (!session || !wanted) return;
    let current = true;
    const { machine, program, sessionId } = session;
    void call<SessionChanges>('agent_session_changes', { machine, program, sessionId })
      .then((value): Loaded<SessionChanges> => ({ state: 'ready', value }))
      .catch((e: unknown): Loaded<SessionChanges> => ({ state: 'error', message: errorText(e) }))
      .then((changes) => current && setRead({ ticket, changes }));
    return () => {
      current = false;
    };
    // The ticket names the session and the round.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, wanted]);
  const changes: Loaded<SessionChanges> | null = !wanted
    ? null
    : read?.ticket === ticket
      ? read.changes
      : { state: 'loading' };
  const value = changes?.state === 'ready' ? changes.value : null;
  // While a refresh reads again, the list keeps the last files rather than showing every change.
  const last = read?.changes.state === 'ready' ? read.changes.value : null;
  const files = last?.kind === 'files' ? last : null;
  const commit =
    value?.kind === 'commit' && value.hash && isCommitHash(value.hash) ? value.hash : null;
  return {
    session,
    on,
    setOn,
    changes,
    commit,
    /** Read the session's files again, with the list. */
    refresh: () => setRound((n) => n + 1),
    /** What the list keeps in a repository: only the session's files while the scope is on. */
    filter:
      session && on && files
        ? (root: string) => {
            const style = sessionPathStyle(session.machine);
            const edited = editedWithin(files.paths, root, session.cwd, style);
            return (file: DiffFile) => editedFile(file, edited, style);
          }
        : undefined,
  };
}
export type SessionScope = ReturnType<typeof useSessionScope>;

/** The bar's base choice: HEAD, two compared revisions, the session's start, or a branch. */
export function BaseChoice({
  data,
  start,
  commit,
}: {
  data: ReviewData;
  start?: DiffBase;
  commit: string | null;
}) {
  const refs = data.refs.state === 'ready' ? data.refs.value : null;
  return (
    <label>
      {tr('git.reviewPane.base')}
      <select
        value={baseValue(data.base)}
        onChange={(e) => {
          const value = e.target.value;
          if (value === COMPARED && start) data.chooseBase(start);
          else if (value === SESSION && commit) data.chooseBase({ kind: 'commit', hash: commit });
          else if (value) data.chooseBase({ kind: 'branch', ref: value });
          else data.chooseBase({ kind: 'workingTree' });
        }}
      >
        <option value="">{tr('git.reviewPane.headUncommittedChanges')}</option>
        {start?.kind === 'refs' && (
          <option value={COMPARED}>
            {tr('git.reviewPane.comparedRefs', {
              left:
                start.left === 'HEAD' ? tr('git.reviewPane.currentBranch') : refLabel(start.left),
              right: refLabel(start.right),
            })}
          </option>
        )}
        {commit && (
          <option value={SESSION}>
            {tr('git.reviewScope.sessionStart', { commit: commit.slice(0, 7) })}
          </option>
        )}
        {refs?.refs.map((name) => (
          <option key={name} value={name}>
            {richText('git.reviewPane.splitFrom', { value1: refLabel(name) })}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The scope switch, shown only on a review opened for a session. Claude Code: only the files the
 * session edited, and whether its records were read whole. Codex: from the commit it started at.
 */
export function ScopeControl({ scope, data }: { scope: SessionScope; data: ReviewData }) {
  const { session, changes, commit } = scope;
  const codex = session?.program === 'codex';
  // Opened for a Codex session: its start is the base once it is known.
  useEffect(() => {
    if (commit) data.chooseBase({ kind: 'commit', hash: commit });
    // Only when the commit becomes known; the user may choose another base afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);
  if (!session) return null;
  const ready = changes?.state === 'ready' ? changes.value : null;
  const note =
    changes?.state === 'loading'
      ? { text: tr('git.reviewScope.reading'), alert: false, title: undefined }
      : changes?.state === 'error'
        ? { text: changes.message, alert: true, title: undefined }
        : ready?.kind === 'files' && ready.partial
          ? {
              text: tr('git.reviewScope.partial'),
              alert: false,
              title: tr('git.reviewScope.partialWhy'),
            }
          : ready?.kind === 'commit' && !commit
            ? { text: tr('git.reviewScope.noCommit'), alert: false, title: undefined }
            : null;
  const checked = codex ? data.base.kind === 'commit' : scope.on;
  return (
    <>
      <label className="review-scope">
        <input
          type="checkbox"
          checked={checked}
          disabled={codex && !commit}
          onChange={(e) => {
            if (!codex) return scope.setOn(e.target.checked);
            data.chooseBase(
              e.target.checked && commit
                ? { kind: 'commit', hash: commit }
                : { kind: 'workingTree' },
            );
          }}
        />
        {codex ? tr('git.reviewScope.sinceStart') : tr('git.reviewScope.sessionFiles')}
      </label>
      {note && (
        <span
          className="review-scope-note"
          role={note.alert ? 'alert' : 'status'}
          title={note.title}
        >
          {note.text}
        </span>
      )}
    </>
  );
}
