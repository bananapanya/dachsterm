// FX.2: the `cd` line a new SSH tab gets at its first prompt, typed into real interactive shells
// on a pty. Bash, Zsh and fish must all land in the folder, whatever its name holds. Needs Docker
// with Linux containers and Node 23.6 or later (it imports the line's TypeScript directly).
// `--local` types into this computer's own Bash, Zsh and fish instead, without Docker.
// When and whether the app types at all (the prompt wait in `terminal/launch.ts`) is not checked
// here: that needs the app on a real connection.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cdLine } from '../src/lib/shell.ts';

const local = process.argv.includes('--local');
// Names a shell could read as something else: quotes, expansions, escapes, globs and a comment.
const names = [
  'plain',
  '공백 있는 폴더',
  "it's",
  'back\\slash',
  '$HOME',
  'a"b',
  'two\\\\\\\\bs',
  'end\\\\',
  '`id`',
  '$(id)',
  '*star?',
  '#hash',
  '-dash',
  'semi;colon&',
  '~tilde',
  "mix '\\' of both",
];

const images = [
  { image: 'alpine:3.24', install: 'apk add --no-cache bash zsh fish util-linux >/dev/null 2>&1' },
  {
    image: 'debian:12',
    install:
      'apt-get update >/dev/null 2>&1 && apt-get install -y --no-install-recommends zsh fish >/dev/null 2>&1',
  },
];
const shells = [
  { name: 'bash', run: 'bash --norc --noprofile -i' },
  { name: 'zsh', run: 'zsh -f -i' },
  { name: 'fish', run: 'fish --no-config -i' },
];

/** A shell script that makes the folders. Runs before the shell under test starts. */
const makeFolders = (root) =>
  names.map((name) => `mkdir -p -- '${path.posix.join(root, name).replace(/'/g, `'\\''`)}'`);

/** Feeds one line per prompt to the shell on a pty and returns everything it printed. */
function typeInto(shell, root, runner) {
  // Every `cd` is followed by a report all three shells read alike, then by going back.
  const lines = names.flatMap((name, i) => [
    cdLine(path.posix.join(root, name)),
    `printf 'AT${i}<%s>\\n' "$PWD"`,
    'cd /',
  ]);
  const record = local
    ? `script -q /dev/null ${shell.run}`
    : `script -q -c ${JSON.stringify(shell.run)} /dev/null`;
  // Each line waits for the previous prompt, as typed input would. stdin ends the pty, so the
  // feeder holds it open until the last line has run.
  const script = `
${makeFolders(root).join('\n')}
cat > "${root}/input" <<'END_OF_INPUT'
${lines.join('\n')}
END_OF_INPUT
{ sleep 2; while IFS= read -r line; do printf '%s\\n' "$line"; sleep 0.3; done < "${root}/input"; sleep 1; printf 'exit\\n'; sleep 0.5; } | ${record} > "${root}/output" 2>&1 || true
base64 < "${root}/output"
`;
  const output = runner(script);
  return Buffer.from(output.replace(/\s/g, ''), 'base64').toString('utf8');
}

function check(label, text, root) {
  let failures = 0;
  names.forEach((name, i) => {
    const want = path.posix.join(root, name);
    // The echo of the typed line holds `AT<n><%s>`; only the printed report holds the folder.
    const got = [...text.matchAll(new RegExp(`AT${i}<([^\\r\\n]*)>\\r?\\n`, 'g'))]
      .map((match) => match[1])
      .filter((value) => value !== '%s')
      .at(-1);
    if (got === want) console.log(`PASS ${label}: ${JSON.stringify(name)}`);
    else {
      failures++;
      console.log(`FAIL ${label}: ${JSON.stringify(name)}: typed ${cdLine(want)}, in ${got}`);
    }
  });
  return failures;
}

const options = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300_000 };
let failures = 0;
let ran = 0;
if (local) {
  for (const shell of shells) {
    const program = ['/bin', '/usr/bin', '/opt/homebrew/bin', '/usr/local/bin']
      .map((folder) => path.join(folder, shell.name))
      .find((candidate) => existsSync(candidate));
    if (!program) {
      console.log(`SKIP ${shell.name}: not installed here`);
      continue;
    }
    const root = mkdtempSync(path.join(tmpdir(), 'dachsterm-cd-'));
    try {
      const run = shell.run.replace(shell.name, program);
      const text = typeInto({ ...shell, run }, root, (script) =>
        execFileSync('/bin/sh', ['-s'], {
          ...options,
          input: script,
          env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', TERM: 'xterm' },
        }),
      );
      failures += check(`${shell.name} (${program})`, text, root);
      ran++;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
} else {
  for (const { image, install } of images)
    for (const shell of shells) {
      const root = '/tmp/fx';
      const text = typeInto(shell, root, (script) =>
        execFileSync('docker', ['run', '--rm', '-i', image, 'sh', '-s'], {
          ...options,
          input: `set -e\n${install}\nexport LANG=C.UTF-8 LC_ALL=C.UTF-8 HOME=/root TERM=xterm\n${script}`,
        }),
      );
      failures += check(`${image} ${shell.name}`, text, root);
      ran++;
    }
}
if (failures || !ran) {
  console.error(failures ? `FAIL ${failures} folder checks` : 'FAIL no shell was checked');
  process.exit(1);
}
console.log(`PASS every folder reached in ${ran} shell runs`);
