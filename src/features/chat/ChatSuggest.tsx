import { useEffect, useRef } from 'react';

/** One row of a list over the prompt box: a command, or a file a message can name. */
export type Suggestion = { key: string; title: string; hint?: string; detail?: string };

/**
 * What the prompt box offers for what is being typed (AC.13). The keys stay with the box, which
 * keeps the focus; this only shows the rows, keeps the chosen one in view and takes a press.
 */
export function ChatSuggest({
  label,
  rows,
  pick,
  choose,
  note,
}: {
  label: string;
  rows: Suggestion[];
  pick: number;
  choose: (index: number) => void;
  /** Said under the rows, such as that more files exist than are listed. */
  note?: string;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [pick, rows]);
  return (
    <ul ref={list} className="chat-popover chat-commands" role="listbox" aria-label={label}>
      {rows.map((row, index) => (
        <li
          key={row.key}
          role="option"
          aria-selected={index === pick}
          onPointerDown={(e) => {
            // The box keeps the focus, and with it the caret the choice is put at.
            e.preventDefault();
            choose(index);
          }}
        >
          <b>{row.title}</b>
          {row.hint && <span className="chat-hint">{row.hint}</span>}
          {row.detail && <span className="chat-detail">{row.detail}</span>}
        </li>
      ))}
      {note && (
        <li className="chat-suggest-note" role="presentation">
          {note}
        </li>
      )}
    </ul>
  );
}
