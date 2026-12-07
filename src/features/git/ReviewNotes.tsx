import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import { noteLocation, type ReviewNote } from './review';
import type { LineRange } from './unifiedDiff';
import { splitPath } from './gitViewModel';
import './gitMessage.css';

/** The comment form for the selected lines. Enter adds it; the comment is one prompt line. */
export function NoteComposer({
  path,
  range,
  add,
  cancel,
}: {
  path: string;
  range: LineRange;
  add: (text: string) => void;
  cancel: () => void;
}) {
  const [text, setText] = useState('');
  const location = noteLocation({ path, ...range });
  const { folder, name } = splitPath(location);
  const submit = () => {
    if (text.trim()) add(text.trim());
  };
  return (
    <form
      className="review-composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <strong title={location}>
        {folder && <span>{folder}/</span>}
        <span>{name}</span>
      </strong>
      <textarea
        className="git-message-input"
        aria-label={tr('git.reviewNotes.comment')}
        placeholder={tr('git.reviewNotes.addCommentForThisLine')}
        autoFocus
        rows={2}
        maxLength={2000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            cancel();
          }
        }}
      />
      <div className="review-composer-actions">
        <button type="button" onClick={cancel}>
          {tr('common.cancel')}
        </button>
        <button className="primary" disabled={!text.trim()}>
          {tr('git.reviewNotes.addToList')}
        </button>
      </div>
    </form>
  );
}

/** The review list, kept in memory until the tab closes, and where it goes. */
export function NoteList({
  notes,
  target,
  remove,
  clear,
  send,
  copy,
}: {
  notes: ReviewNote[];
  target: string;
  remove: (id: string) => void;
  clear: () => void;
  send: () => void;
  copy: () => void;
}) {
  return (
    <section className="review-notes" aria-label={tr('git.reviewNotes.reviewList')}>
      <header>
        <strong>{richText('git.reviewNotes.reviewList2', { value1: notes.length })}</strong>
        <button type="button" onClick={clear}>
          {tr('git.reviewNotes.clear')}
        </button>
        <button type="button" onClick={copy}>
          {tr('common.copy')}
        </button>
        <button
          className="primary"
          type="button"
          title={tr('git.reviewNotes.insertIntoTerminalLineEnter', { target })}
          onClick={send}
        >
          {richText('git.reviewNotes.sendViaPrompt', { target })}
        </button>
      </header>
      <ul>
        {notes.map((note) => (
          <li key={note.id}>
            <code>{noteLocation(note)}</code>
            <span>{note.text}</span>
            <button
              type="button"
              aria-label={tr('git.reviewNotes.deleteComment', { value1: noteLocation(note) })}
              onClick={() => remove(note.id)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
