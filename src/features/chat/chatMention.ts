/** Naming a file in a message with `@` (AC.13): finding what is being typed, and what it matches. */

/** What `chat_files` gives back: paths under the chat's folder, with `/` between their parts. */
export type FileList = { files: string[]; truncated: boolean };

/** The `@word` the caret is in or just after: where it starts and what was typed of it. */
export function mentionAt(text: string, caret: number): { from: number; word: string } | null {
  const before = text.slice(0, caret);
  // After a space or at the start, so an address like a@b.c is left alone.
  const found = /(?:^|\s)@("[^"]*|[^\s"@]*)$/.exec(before);
  if (!found) return null;
  const word = found[1];
  return { from: caret - word.length - 1, word: word.replace(/^"/, '') };
}

const nfc = (text: string) => text.normalize('NFC').toLowerCase();

/** How well `path` answers `word`; 0 when it does not. A name is worth more than a folder. */
function score(path: string, word: string): number {
  if (!word) return 1;
  const full = nfc(path);
  const name = full.slice(full.lastIndexOf('/') + 1);
  if (name === word) return 100;
  if (name.startsWith(word)) return 80;
  if (name.includes(word)) return 60;
  if (full.startsWith(word)) return 50;
  if (full.includes(word)) return 40;
  // The letters in order, as in `cps` for `chat/ChatPane.tsx`.
  let at = 0;
  for (const letter of word) {
    at = full.indexOf(letter, at);
    if (at < 0) return 0;
    at++;
  }
  return 10;
}

/** The files that answer `word`, best first; among equals the shorter path, then by name. */
export function mentionMatches(files: readonly string[], word: string, limit = 50): string[] {
  const wanted = nfc(word);
  const scored: [number, string][] = [];
  for (const path of files) {
    const points = score(path, wanted);
    if (points) scored.push([points, path]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].length - b[1].length || a[1].localeCompare(b[1]));
  return scored.slice(0, limit).map(([, path]) => path);
}

/** A path as the agent reads it in a message. One with a space is quoted. */
export const mentionText = (path: string) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

/** `text` with the mention at `from`..`caret` replaced by `path`, and where the caret goes. */
export function withMention(text: string, from: number, caret: number, path: string) {
  const put = `${mentionText(path)} `;
  // The rest of a name the caret stands in goes with it: up to the quote that closes it, or to
  // the end of the word. A space already after it is not doubled.
  const tail = text[from + 1] === '"' ? /^[^"\n]*"/ : /^[^\s"@]*/;
  const rest = text.slice(caret).replace(tail, '').replace(/^ /, '');
  return { text: text.slice(0, from) + put + rest, caret: from + put.length };
}
