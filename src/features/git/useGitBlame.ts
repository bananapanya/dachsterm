import { tr } from '../../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorAddonProps } from '../../lib/editorLines';
import { subscribeGitChanges } from '../../lib/gitChanges';
import { call, errorText } from '../../lib/ipc';
import { sameSource } from '../../lib/source';
import {
  alignLines,
  blameText,
  lineBlame,
  parsePorcelain,
  trackEdits,
  unavailableText,
  type BlameCommit,
  type BlameLine,
  type BlameRead,
  type BlameUnavailable,
  type Origin,
} from './gitBlame';
import { getBlameShown, setBlameShown, setBlameStatus, useBlameShown } from './gitBlameStore';

type Result =
  | { kind: 'ready'; root: string; lines: BlameLine[] }
  | { kind: 'unavailable'; reason: BlameUnavailable }
  | { kind: 'failed'; message: string };

type Answer = { key: string; result: Result };

export type OpenBlameCommit = (commit: BlameCommit, root: string, anchor: DOMRect) => void;

/** Each read has its own ID, so stopping an old one can never stop the read that replaced it. */
let reads = 0;

function resultOf(read: BlameRead): Result | null {
  if (read.kind === 'stopped') return null;
  if (read.kind !== 'blame') return { kind: 'unavailable', reason: read.kind };
  const lines = parsePorcelain(read.porcelain);
  return lines
    ? { kind: 'ready', root: read.root, lines }
    : { kind: 'failed', message: tr('git.blame.unreadable') };
}

/** Reads a file's line authors when the view is on, again after each save, and stops on leaving. */
function useBlameRead({ id, source, path, encoding, saves }: EditorAddonProps, shown: boolean) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [again, setAgain] = useState(0);
  const key = JSON.stringify([source, path, encoding, saves, again]);
  useEffect(() => {
    if (!shown || source.kind === 'ftp') return;
    const request = `${id}:${++reads}`;
    let pending = true;
    call<BlameRead>('git_blame', { id: request, source, path, encoding }).then(
      (read) => {
        pending = false;
        const result = resultOf(read);
        if (result) setAnswer({ key, result });
      },
      (e: unknown) => {
        pending = false;
        setAnswer({ key, result: { kind: 'failed', message: errorText(e) } });
      },
    );
    return () => {
      if (!pending) return;
      // The tab closed, the view was turned off or a newer read started; Git need not finish.
      call('git_blame_cancel', { id: request }).catch(() => {
        // The read ends by its own limits anyway.
      });
    };
    // `key` names every other input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, key]);
  // A commit or stage in the Git view changes which lines are committed.
  const root = answer?.result.kind === 'ready' ? answer.result.root : null;
  useEffect(() => {
    if (!shown || !root) return;
    return subscribeGitChanges((change) => {
      if (change.kind === 'index' && change.root === root && sameSource(change.source, source))
        setAgain((count) => count + 1);
    });
  }, [shown, root, source]);
  const retry = useCallback(() => setAgain((count) => count + 1), []);
  if (!shown || source.kind === 'ftp') return { state: null, retry };
  if (answer?.key === key) return { state: answer.result, retry };
  // What was read before stays while the saved file is read again; edits are followed meanwhile.
  if (answer?.result.kind === 'ready') return { state: answer.result, retry };
  return { state: 'loading' as const, retry };
}

/**
 * Line authors in a file tab (GV.3): a menu entry turns them on, then the cursor's line shows its
 * author after its end and in the status bar. Edits are followed in the editor, so typing never
 * runs Git; a line that no longer reads as Git has it shows as not committed.
 */
export function useGitBlame(props: EditorAddonProps, openCommit: OpenBlameCommit) {
  const { id, editor, source } = props;
  const shown = useBlameShown();
  const { state, retry } = useBlameRead(props, shown);
  const showing = useRef<{ commit: BlameCommit; root: string } | null>(null);
  const openShowing = useCallback(
    (anchor: DOMRect) => {
      if (showing.current) openCommit(showing.current.commit, showing.current.root, anchor);
    },
    [openCommit],
  );

  useEffect(() => {
    if (source.kind === 'ftp') return;
    return editor.addMenuItem({
      id: 'dachsterm.gitBlame',
      label: shown ? tr('git.blame.hide') : tr('git.blame.show'),
      order: 3,
      run: () => setBlameShown(!getBlameShown()),
    });
  }, [editor, shown, source.kind]);
  useEffect(() => editor.onEndNoteClick(openShowing), [editor, openShowing]);
  useEffect(() => () => setBlameStatus(id, null), [id]);

  const ready = state !== null && state !== 'loading' && state.kind === 'ready' ? state : null;
  useEffect(() => {
    if (ready) return;
    showing.current = null;
    editor.setEndNote(null);
    if (state === null) return setBlameStatus(id, null);
    if (state === 'loading')
      return setBlameStatus(id, {
        text: tr('git.blame.reading'),
        title: tr('git.blame.reading'),
      });
    if (state.kind === 'failed')
      return setBlameStatus(id, {
        text: tr('git.blame.failed'),
        title: state.message,
        open: retry,
      });
    if (state.kind !== 'unavailable') return;
    const text = unavailableText(state.reason);
    setBlameStatus(id, {
      text,
      title: text,
      open: state.reason === 'timedOut' ? retry : undefined,
    });
  }, [ready, state, editor, id, retry]);

  useEffect(() => {
    if (!ready) return;
    const blamed = ready.lines.map((line) => line.text);
    const textOf = (origin: number) => blamed[origin] ?? '';
    const all = () => Array.from({ length: editor.lineCount() }, (_, i) => editor.lineText(i + 1));
    let origins: Origin[] = alignLines(blamed, all());
    const show = () => {
      const line = editor.cursorLine();
      const commit = lineBlame(ready.lines, origins, line, editor.lineText(line));
      const text = blameText(commit);
      showing.current = commit && { commit, root: ready.root };
      editor.setEndNote({ line, text });
      setBlameStatus(id, {
        text,
        title: commit ? tr('git.blame.openCommit', { hash: commit.hash.slice(0, 7) }) : text,
        open: commit ? openShowing : undefined,
      });
    };
    show();
    const offEdit = editor.onEdit((edits) => {
      origins = trackEdits(origins, edits, editor.lineText, textOf);
      if (origins.length !== editor.lineCount()) origins = alignLines(blamed, all());
      show();
    });
    const offCursor = editor.onCursorLine(show);
    return () => {
      offEdit();
      offCursor();
      showing.current = null;
      editor.setEndNote(null);
    };
  }, [ready, editor, id, openShowing]);
}
