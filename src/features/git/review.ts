import { tr } from '../../lib/i18n';
import type { LineRange } from './unifiedDiff';

/** One comment on a line range. The list lives in memory only and is gone when the tab closes. */
export type ReviewNote = LineRange & { id: string; path: string; text: string };

/**
 * Why a prompt was not filled in. The review never types into a terminal other than the one it
 * was opened for, and never into one that would pass the text on to other panes. A review opened
 * for an agent session fills the tab or the chat running it (`chat`), or, when neither is known,
 * leaves the text on the clipboard (`unknown`).
 */
export type Delivery =
  'sent' | 'closed' | 'changed' | 'disconnected' | 'shared' | 'chat' | 'unknown';
export const deliveryText: Record<Delivery, string> = {
  get sent() {
    return tr('git.review.promptInsertedPleaseReviewThe');
  },
  get closed() {
    return tr('git.review.targetTerminalIsClosedAnd');
  },
  get changed() {
    return tr('git.review.targetTerminalHasReconnectedAnd');
  },
  get disconnected() {
    return tr('git.review.connectionToTargetTerminalWas');
  },
  get shared() {
    return tr('git.review.targetTerminalIsInSimultaneous');
  },
  get chat() {
    return tr('git.review.filledChat');
  },
  get unknown() {
    return tr('git.review.copiedNoTab');
  },
};

/**
 * Server names and typed comments may hold control characters. An escape could end a bracketed
 * paste early and a line break would press Enter, so both become spaces.
 */
// eslint-disable-next-line no-control-regex
const control = /[\u0000-\u001f\u007f-\u009f]+/g;
const plain = (text: string) => text.replace(control, ' ').replace(/ {2,}/g, ' ').trim();

export function noteLocation(note: Pick<ReviewNote, 'path' | 'side' | 'start' | 'end'>) {
  const lines = note.start === note.end ? `${note.start}` : `${note.start}-${note.end}`;
  return `${plain(note.path)}:${lines}${note.side === 'old' ? tr('git.review.deletedLine') : ''}`;
}

/**
 * `src/foo.ts:42-47 comment`, one note per line. Without bracketed paste a line break would run
 * the line, so the notes then share one line.
 */
export function promptText(notes: ReviewNote[], multiline: boolean) {
  const lines = notes.map((note) => `${noteLocation(note)} ${plain(note.text)}`.trim());
  return lines.join(multiline ? '\n' : ' / ');
}
