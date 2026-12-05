import { tr } from '../../lib/i18n';
import { useEffect, useRef } from 'react';
import { Icon } from '../../components/Icon';
import type { ChangeKind } from './lineChanges';

/** The most lines of one side the preview lists; the rest are counted. */
export const MAX_PEEK_LINES = 200;

function kindText(kind: ChangeKind) {
  switch (kind) {
    case 'added':
      return tr('editor.gitChanges.added');
    case 'modified':
      return tr('editor.gitChanges.modified');
    case 'deleted':
      return tr('editor.gitChanges.deleted');
  }
}

function Lines({ lines, side }: { lines: string[]; side: 'removed' | 'added' }) {
  const shown = lines.slice(0, MAX_PEEK_LINES);
  const sign = side === 'removed' ? '-' : '+';
  return (
    <>
      {shown.map((line, index) => (
        <div key={index} className="change-peek-line" data-side={side}>
          <span className="change-peek-sign" aria-hidden="true">
            {sign}
          </span>
          {line}
        </div>
      ))}
      {lines.length > shown.length && (
        <div className="change-peek-more">
          {tr('editor.gitChanges.moreLines', { count: lines.length - shown.length })}
        </div>
      )}
    </>
  );
}

/**
 * One change of a file tab against Git's copy, drawn between its lines (GV.2): what was there
 * before, what is there now, and what to do with it. `note` says why it cannot be staged or
 * discarded now, or how that failed.
 */
export function ChangePeek({
  position,
  total,
  kind,
  removed,
  added,
  note,
  busy,
  focus,
  stage,
  discard,
  previous,
  next,
  close,
}: {
  position: number;
  total: number;
  kind: ChangeKind;
  removed: string[];
  added: string[];
  note: string;
  /** Acting is not possible now: a note says why, or Git is being read or run. */
  busy: boolean;
  /** Takes the focus, as when a key opened it. */
  focus: boolean;
  stage: () => void;
  discard: () => void;
  previous: () => void;
  next: () => void;
  close: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) box.current?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <div
      className="change-peek"
      role="region"
      aria-label={tr('editor.gitChanges.peek')}
      tabIndex={-1}
      ref={box}
      data-change-peek={kind}
    >
      <div className="change-peek-head">
        <span className="change-peek-title">
          {tr('editor.gitChanges.position', { current: position, total })} · {kindText(kind)}
        </span>
        <button type="button" disabled={busy} onClick={stage}>
          {tr('editor.gitLines.stageChange')}
        </button>
        <button type="button" disabled={busy} onClick={discard}>
          {tr('editor.gitLines.discardChange')}
        </button>
        <span className="change-peek-tools">
          <button
            type="button"
            className="change-peek-tool"
            aria-label={tr('editor.gitChanges.previous')}
            title={tr('editor.gitChanges.previous')}
            onClick={previous}
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            className="change-peek-tool"
            data-down=""
            aria-label={tr('editor.gitChanges.next')}
            title={tr('editor.gitChanges.next')}
            onClick={next}
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            className="change-peek-tool"
            aria-label={tr('common.close')}
            title={tr('common.close')}
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </span>
      </div>
      {note && (
        <p className="change-peek-note" role="alert">
          {note}
        </p>
      )}
      <div className="change-peek-lines">
        <Lines lines={removed} side="removed" />
        <Lines lines={added} side="added" />
      </div>
    </div>
  );
}
