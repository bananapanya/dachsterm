/** The consonants a syllable can start with, in Unicode's order. */
const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const first = 0xac00;
const last = 0xd7a3;
const finals = 28;
const perInitial = 21 * finals;

const isSyllable = (code: number) => code >= first && code <= last;

/** Whether a typed letter stands for a letter of the text. */
function stands(typed: string, letter: string, composing: boolean) {
  if (typed === letter) return true;
  const code = letter.charCodeAt(0);
  if (!isSyllable(code)) return false;
  const initial = initials.indexOf(typed);
  if (initial >= 0) return Math.floor((code - first) / perInitial) === initial;
  const typedCode = typed.charCodeAt(0);
  return (
    composing &&
    isSyllable(typedCode) &&
    (typedCode - first) % finals === 0 &&
    Math.floor((code - first) / finals) === (typedCode - first) / finals
  );
}

/**
 * Where a word is in the text, or -1. Korean is found by initial consonants too, and by a last
 * syllable still being typed without its final consonant. Both strings are NFC and in one case.
 */
export function hangulIndex(text: string, word: string) {
  for (let at = 0; at + word.length <= text.length; at++) {
    let i = 0;
    while (i < word.length && stands(word[i], text[at + i], i === word.length - 1)) i++;
    if (i === word.length) return at;
  }
  return -1;
}
