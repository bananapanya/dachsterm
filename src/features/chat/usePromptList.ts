import { useEffect, useMemo, useState } from 'react';
import { tr } from '../../lib/i18n';
import { commandRows, type AppCommandId, type CommandSource } from './chatCommands';
import { mentionAt, mentionMatches, withMention, type FileList } from './chatMention';
import type { ChatSession } from './chatSession';
import type { Suggestion } from './ChatSuggest';

/** The rows drawn of a long list of commands or files; typing narrows it. */
const maxRows = 50;

/** What choosing a row does: puts text in the prompt box, or runs one of the app's commands. */
export type PromptChoice =
  { kind: 'text'; text: string; caret?: number } | { kind: 'command'; id: AppCommandId };

/** The commands or files offered for what is being typed (AC.13, AC.14). */
export function usePromptList(
  session: ChatSession,
  source: CommandSource,
  { draft, caret, hidden }: { draft: string; caret: number; hidden: boolean },
) {
  const [files, setFiles] = useState<FileList | null>(null);
  const { chat } = source;
  const commands = hidden ? [] : commandRows(source, draft, maxRows);
  const mention = hidden || commands.length ? null : mentionAt(draft, caret);
  const naming = mention !== null;
  // The files are asked for when a name is begun, and again once a turn may have changed them.
  useEffect(() => {
    if (!naming) return;
    let live = true;
    void session.work.files().then((list) => live && setFiles(list));
    return () => {
      live = false;
    };
  }, [naming, session, chat.phase]);
  // Up to 20,000 paths are ranked: not again for every piece of a reply drawn meanwhile.
  const word = mention?.word;
  const paths = useMemo(
    () => (word !== undefined && files ? mentionMatches(files.files, word, maxRows) : []),
    [files, word],
  );
  const rows: Suggestion[] = commands.length
    ? commands.map((row) =>
        row.by === 'app'
          ? {
              key: `app:${row.id}`,
              group: tr('chat.chatCommands.ofTheChat'),
              title: `/${row.id}`,
              detail: row.title,
            }
          : {
              key: row.command.value,
              group: tr('chat.chatCommands.ofTheAgent', { agent: session.program }),
              title: `/${row.command.value}`,
              hint: row.command.hint,
              detail: row.command.detail,
            },
      )
    : paths.map((path) => {
        const cut = path.lastIndexOf('/') + 1;
        return { key: path, title: path.slice(cut), detail: path.slice(0, cut) };
      });
  return {
    rows,
    label: commands.length ? tr('chat.chatComposer.command') : tr('chat.chatComposer.files'),
    note: !commands.length && files?.truncated ? tr('chat.chatComposer.moreFiles') : undefined,
    choice: (index: number): PromptChoice | null => {
      const row = commands[index];
      if (row?.by === 'app') return { kind: 'command', id: row.id };
      if (row) return { kind: 'text', text: `/${row.command.value} ` };
      if (!mention || !paths[index]) return null;
      return { kind: 'text', ...withMention(draft, mention.from, caret, paths[index]) };
    },
  };
}
