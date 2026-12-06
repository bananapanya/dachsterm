import { tr } from '../../../lib/i18n';
import { UserError } from '../../../lib/ipc';

export const isCurl = (text: string) => /^\s*curl(?:\.exe)?(?:\s|$)/i.test(text);
export const invalid = (): never => {
  throw new UserError(tr('api.exchange.invalidCurl'));
};

// Tokenize copied shell syntax. Nothing here runs a shell or opens a referenced file.
export function words(input: string) {
  if (!isCurl(input) || input.length > 2 * 1024 * 1024) invalid();
  const text = input.trim().replace(/(?:\\|\^|\x60)\r?\n/g, '');
  const tokens: string[] = [];
  let word = '',
    delimiter = '',
    started = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i],
      next = text[i + 1];
    if (delimiter && c === delimiter) {
      delimiter = '';
      continue;
    }
    if (!delimiter && (c === "'" || c === '"')) {
      delimiter = c;
      started = true;
      continue;
    }
    if (
      c === '\\' &&
      delimiter !== "'" &&
      next !== undefined &&
      (!delimiter || /["\\$\x60]/.test(next))
    ) {
      word += next;
      started = true;
      i++;
      continue;
    }
    if (!delimiter && /\s/.test(c)) {
      if (started) tokens.push(word);
      word = '';
      started = false;
      continue;
    }
    if (!delimiter && /[|;<>\x60]/.test(c)) invalid();
    word += c;
    started = true;
  }
  if (delimiter) invalid();
  if (started) tokens.push(word);
  return tokens.slice(1);
}
