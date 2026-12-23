import { tr } from '../../../lib/i18n';
import { UserError } from '../../../lib/ipc';

export const isCurl = (text: string) => /^\s*curl(?:\.exe)?(?:\s|$)/i.test(text);
export const invalid = (): never => {
  throw new UserError(tr('api.exchange.invalidCurl'));
};

const escapes: Record<string, string> = {
  a: '\x07',
  b: '\b',
  e: '\x1b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
};
// Read the inside of a bash `$'…'` word, which a browser writes when a body has a newline or
// a quote. Returns the decoded text and the index of the closing quote.
function ansiC(text: string, from: number): [string, number] {
  let out = '';
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "'") return [out, i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    const rest = text.slice(i + 1);
    const code =
      /^x([0-9a-fA-F]{1,2})/.exec(rest) ??
      /^u([0-9a-fA-F]{1,4})/.exec(rest) ??
      /^U([0-9a-fA-F]{1,8})/.exec(rest);
    const octal = /^[0-7]{1,3}/.exec(rest);
    if (code) {
      const point = parseInt(code[1], 16);
      if (point > 0x10ffff) invalid();
      out += String.fromCodePoint(point);
      i += code[0].length;
    } else if (octal) {
      out += String.fromCharCode(parseInt(octal[0], 8));
      i += octal[0].length;
    } else if (rest) {
      out += escapes[rest[0]] ?? rest[0];
      i++;
    }
  }
  return invalid();
}

// Tokenize copied shell syntax. Nothing here runs a shell or opens a referenced file.
export function words(input: string) {
  if (!isCurl(input) || input.length > 2 * 1024 * 1024) invalid();
  let text = input.trim().replace(/(?:\\|\^|\x60)\r?\n/g, '');
  // A browser's Windows copy writes every quote as `^"` and escapes other characters with `^`.
  if (text.includes('^"')) text = text.replace(/\^([\s\S])/g, '$1');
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
    if (!delimiter && c === '$' && next === "'") {
      const [value, end] = ansiC(text, i + 2);
      word += value;
      started = true;
      i = end;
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
