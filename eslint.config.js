import js from '@eslint/js';
import ts from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
export default ts.config(
  {
    ignores: [
      'dist/**',
      '**/target/**',
      'node_modules/**',
      'src-tauri/gen/**',
      'test-results/**',
      'test-results-native/**',
      // Local tools and their working files, which git ignores too.
      '.tools/**',
      '.github/modernize/**',
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': hooks },
    rules: {
      ...hooks.configs.recommended.rules,
      'react-hooks/exhaustive-deps': ['warn', { additionalHooks: '^useLocalizedMemo$' }],
    },
  },
  {
    // A fixed pause passes on a fast machine and fails on a slow CI runner: wait for the condition
    // with expect or expect.poll. A pause that checks nothing happens, or outlasts a timer of the
    // app, says why in its disable comment.
    files: ['tests/ui/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'page',
          property: 'waitForTimeout',
          message: 'Wait for the condition with expect or expect.poll instead of a fixed pause.',
        },
      ],
    },
  },
  {
    // Later work uses features/editor's boundary, so replacing the component stays in these files.
    files: ['**/*.{ts,tsx,js,mjs}'],
    ignores: [
      'src/features/editor/MonacoEditors.tsx',
      'src/features/editor/monacoLines.ts',
      'src/features/editor/monacoLineBars.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['monaco-editor', 'monaco-editor/*'],
              message: 'Use CodeEditor from src/features/editor.',
            },
          ],
        },
      ],
    },
  },
);
