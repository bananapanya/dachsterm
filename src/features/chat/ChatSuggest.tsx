import { Fragment, useEffect, useRef } from 'react';

/** One row of a list over the prompt box: a command, or a file a message can name. */
export type Suggestion = {
  key: string;
  title: string;
  hint?: string;
  detail?: string;
  /** The heading it is under, shown where it changes. */
  group?: string;
};

/**
 * What the prompt box offers for what is being typed (AC.13). The keys stay with the box, which
 * keeps the focus; this only shows the rows, keeps the chosen one in view and takes a press.
 */
export function ChatSuggest({
  id,
  label,
  rows,
  pick,
  choose,
  note,
}: {
  /** Names the list and, with its place, each row, for the box that has the focus to point at. */
  id: string;
  label: string;
  rows: Suggestion[];
  pick: number;
  choose: (index: number) => void;
  /** Said under the rows, such as that more files exist than are listed. */
  note?: string;
}) {
  const list = useRef<HTMLUListElement>(null);
  // Only when another row is chosen: a reply being written draws the list again and again, and a
  // list scrolled by hand must stay where it was put.
  const chosen = rows[pick]?.key;
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [pick, chosen]);
  return (
    <ul ref={list} id={id} className="chat-popover chat-commands" role="listbox" aria-label={label}>
      {rows.map((row, index) => (
        <Fragment key={row.key}>
          {row.group && row.group !== rows[index - 1]?.group && (
            <li className="chat-suggest-group" role="presentation">
              {row.group}
            </li>
          )}
          <li
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === pick}
            onPointerDown={(e) => {
              // The box keeps the focus, and with it the caret the choice is put at.
              e.preventDefault();
              if (e.button === 0) choose(index);
            }}
          >
            <b>{row.title}</b>
            {row.hint && <span className="chat-hint">{row.hint}</span>}
            {row.detail && <span className="chat-detail">{row.detail}</span>}
          </li>
        </Fragment>
      ))}
      {note && (
        <li className="chat-suggest-note" role="presentation">
          {note}
        </li>
      )}
    </ul>
  );
}
