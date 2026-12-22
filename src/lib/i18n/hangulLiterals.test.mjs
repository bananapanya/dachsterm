// A .mjs test because this one reads the disk and the project has no Node type definitions.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * App copy lives in the catalogs, so a Korean string in the code is a sentence that stays Korean
 * in English. These files keep Korean on purpose: data that matches Korean input or output, or
 * names that are identifiers rather than copy. Comments are not read.
 */
const allowed = {
  'src/lib/i18n/index.ts': "the language's own name, shown in every language",
  'src/lib/hangulMatch.ts': 'the consonants a Korean search is typed with',
  'src/features/terminal/hangulInput.ts': 'a pattern of Hangul characters',
  'src/features/terminal/commandItems.ts': 'placeholder words of the Korean command examples',
  'src/features/terminal/highlightRules.ts': 'password prompts that Korean servers print',
  'src/features/games/boards/janggi.ts': 'janggi formation names, translated by key',
  'src/features/games/boards/royal.ts': 'janggi formation names, translated by key',
  'src/features/games/boards/BoardGames.tsx': 'janggi formation names, translated by key',
  'src/features/editor/fileText.ts': 'line ending kinds, ids translated by key where shown',
  'src/features/editor/FileStatusItems.tsx': 'line ending kinds, compared as ids',
  'src/features/editor/GitDiffPane.tsx': 'line ending kinds, compared as ids',
  'src/features/editor/TextDocument.tsx': 'line ending kinds, compared as ids',
  'src/features/kube/treeText.ts': 'a pattern of wide characters',
  'src/themes/contract.ts': 'theme category ids, translated by key in ThemePicker',
  'src/themes/presets/collection.ts': 'theme category ids',
  'src/themes/presets/light.ts': 'theme category ids',
  'src/themes/presets/monochrome.ts': 'theme category ids',
  'src/themes/presets/pixel.ts': 'theme category ids',
  'src/themes/presets/retro.ts': 'theme category ids',
  'src/themes/themeFonts.ts': 'a Hangul letter that asks the browser for the Korean part of a font',
};
/** Folders whose copy has not moved to the catalogs yet. Empty since I18N.3. */
/** @type {string[]} */
const pending = [];

const root = fileURLToPath(new URL('../../..', import.meta.url));
const hangul = /[ㄱ-ㆎ가-힣]/;

/** @param {string} dir @returns {string[]} */
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The string, template and JSX text pieces of a file that hold Hangul, with their lines. */
/** @param {string} path @param {string} text */
function hangulLiterals(path, text) {
  // Most files hold no Hangul at all, and parsing is the slow part.
  if (!hangul.test(text)) return [];
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  /** @type {string[]} */
  const found = [];
  /** @param {import('typescript').Node} node */
  const visit = (node) => {
    if (
      (ts.isStringLiteralLike(node) ||
        ts.isTemplateLiteralToken(node) ||
        ts.isJsxText(node) ||
        ts.isRegularExpressionLiteral(node)) &&
      hangul.test(node.getText(file))
    ) {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      found.push(`${line}: ${node.getText(file).trim().slice(0, 60)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('Korean text in the code', () => {
  it('appears only in the catalogs and in the files listed here', () => {
    /** @type {Record<string, string[]>} */
    const offending = {};
    for (const path of sources(join(root, 'src'))) {
      const name = relative(root, path).replaceAll('\\', '/');
      if (allowed[name] || pending.some((dir) => name.startsWith(dir))) continue;
      const found = hangulLiterals(name, readFileSync(path, 'utf8'));
      if (found.length) offending[name] = found;
    }
    expect(offending).toEqual({});
  }, 60_000);

  it('still needs every allowed file', () => {
    const stale = Object.keys(allowed).filter(
      (name) => !hangulLiterals(name, readFileSync(join(root, name), 'utf8')).length,
    );
    expect(stale).toEqual([]);
  }, 60_000);
});
