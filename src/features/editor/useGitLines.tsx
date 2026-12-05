import { tr } from '../../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import type { DiffLines, DiffPick } from './editorTypes';
import { ConfirmDialog } from './FileDialogs';
import type { GitDiffTarget, GitFileDiff } from './gitFileDiff';
import {
  applyGitLines,
  chooseLines,
  lineOps,
  linesBlock,
  linesBlockText,
  linesFailureText,
  seenOf,
  type LineChoice,
  type LineOp,
} from './gitLines';

function labels(op: LineOp, selection: boolean) {
  switch (op) {
    case 'stage':
      return selection ? tr('editor.gitLines.stageSelected') : tr('editor.gitLines.stageChange');
    case 'unstage':
      return selection
        ? tr('editor.gitLines.unstageSelected')
        : tr('editor.gitLines.unstageChange');
    case 'discard':
      return selection
        ? tr('editor.gitLines.discardSelected')
        : tr('editor.gitLines.discardChange');
  }
}

/**
 * The diff tab's right-click entries for chosen lines (GV.1), and what they show: why they could
 * not run, and the question before a discard.
 */
export function useGitLines({
  source,
  target,
  diff,
  live,
  dirty,
}: {
  source: Source;
  target: GitDiffTarget;
  diff: GitFileDiff;
  live: boolean;
  dirty: boolean;
}) {
  const [message, setMessage] = useState('');
  const [discarding, setDiscarding] = useState<LineChoice | null>(null);
  const running = useRef(false);
  const latest = useRef({ source, target, diff, live, dirty });
  useEffect(() => {
    latest.current = { source, target, diff, live, dirty };
  });

  const run = useCallback(async (op: LineOp, choice: LineChoice) => {
    if (running.current) return;
    running.current = true;
    setMessage('');
    const { source, target, diff } = latest.current;
    try {
      const result = await applyGitLines({
        source,
        root: target.folder,
        path: target.path,
        oldPath: op === 'unstage' ? target.oldPath : null,
        op,
        untracked: target.compare.kind === 'untracked',
        choice,
        seen: seenOf(diff),
      });
      if (result.kind === 'failed') setMessage(linesFailureText(result));
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      running.current = false;
    }
  }, []);

  const attach = useCallback(
    (lines: DiffLines) => {
      const act = (op: LineOp) => async (pick: DiffPick) => {
        const { diff, live, dirty } = latest.current;
        const block = linesBlock(diff, live, dirty);
        if (block) return setMessage(linesBlockText(block));
        const choice = chooseLines(pick, await lines.changes());
        if (!choice) return setMessage(tr('editor.gitLines.nothingHere'));
        if (op === 'discard') return setDiscarding(choice);
        void run(op, choice);
      };
      lineOps(latest.current.target.compare).forEach((op, index) => {
        for (const selection of [true, false])
          lines.addMenuItem({
            id: `dachsterm.gitLines.${op}.${selection ? 'selection' : 'change'}`,
            label: labels(op, selection),
            order: 10 + index,
            selection,
            run: (pick) => void act(op)(pick),
          });
      });
    },
    [run],
  );

  const view = (
    <>
      {message && (
        <p className="file-tab-banner" role="alert" data-git-lines="">
          {message}
        </p>
      )}
      {discarding && (
        <ConfirmDialog
          title={tr('editor.gitLines.discardTitle')}
          action={tr('editor.gitLines.discard')}
          cancel={() => setDiscarding(null)}
          confirm={() => {
            const choice = discarding;
            setDiscarding(null);
            void run('discard', choice);
          }}
        >
          <p>{tr('editor.gitLines.discardBody')}</p>
        </ConfirmDialog>
      )}
    </>
  );
  return { attach: lineOps(target.compare).length ? attach : undefined, view };
}
