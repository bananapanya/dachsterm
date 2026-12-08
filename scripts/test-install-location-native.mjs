// macOS only. Runs the debug app from a copy outside a stand-in Applications folder that already
// holds an older DachsTerm, moves it from the start-up question, and checks that the copy replaced
// the old app and started from there. Never touches /Applications or the user's data.
// Needs `npm run tauri -- build --debug --no-bundle` first.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp, testBinary } from './lib/native-app.mjs';

if (process.platform !== 'darwin') {
  console.log('SKIP install location: macOS only');
  process.exit(0);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const root = await mkdtemp(path.join(tmpdir(), 'dachsterm-install-location-'));
const data = path.join(root, 'data');
const applications = path.join(root, 'Applications');
const source = path.join(root, 'Downloads', 'DachsTerm.app');
const target = path.join(applications, 'DachsTerm.app');
const { version } = JSON.parse(await readFile('src-tauri/tauri.conf.json', 'utf8'));
// The bundle id keeps this copy apart from the installed app in LaunchServices.
const bundleId = 'com.bananapanya.dachsterm.install-location-test';
const plist = (bundleVersion) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>dachsterm</string>
<key>CFBundleIdentifier</key><string>${bundleId}</string>
<key>CFBundleName</key><string>DachsTerm</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${bundleVersion}</string>
</dict></plist>
`;
async function bundle(at, bundleVersion, binary) {
  await mkdir(path.join(at, 'Contents', 'MacOS'), { recursive: true });
  await writeFile(path.join(at, 'Contents', 'Info.plist'), plist(bundleVersion));
  if (binary) await copyFile(binary, path.join(at, 'Contents', 'MacOS', 'dachsterm'));
}
const runningFrom = (exe) => {
  try {
    return execFileSync('/usr/bin/pgrep', ['-f', exe], { encoding: 'utf8' }).trim().split('\n');
  } catch {
    return [];
  }
};

let handle;
let stage = 'prepare';
const movedExe = path.join(target, 'Contents', 'MacOS', 'dachsterm');
try {
  await bundle(source, version, testBinary());
  execFileSync('/bin/chmod', ['+x', path.join(source, 'Contents', 'MacOS', 'dachsterm')]);
  await bundle(target, '0.0.1');
  await mkdir(data, { recursive: true });
  // A downloaded app carries the quarantine flag. A copy that kept it would run from a random
  // read-only folder again and ask to move on every start. The flag goes on a file the test does
  // not execute, so Gatekeeper does not judge the unsigned test binary.
  execFileSync('/usr/bin/xattr', [
    '-w',
    'com.apple.quarantine',
    '0081;00000000;Chrome;',
    path.join(source, 'Contents', 'Info.plist'),
  ]);

  stage = 'start-up question';
  handle = await launchNativeApp({
    executable: path.join(source, 'Contents', 'MacOS', 'dachsterm'),
    directory: data,
    env: { DACHSTERM_TEST_APPLICATIONS: applications },
  });
  const { page } = handle;
  page.setDefaultTimeout(20000);
  const dialog = page.getByRole('dialog', { name: '응용 프로그램 폴더로 옮길까요?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(source);
  await expect(dialog).toContainText('DachsTerm 0.0.1을 이 앱으로 바꿉니다.');

  stage = 'move and restart';
  await dialog.getByRole('button', { name: '옮기고 다시 시작' }).click();
  for (let i = 0; i < 100 && handle.app.exitCode === null && handle.app.signalCode === null; i++)
    await sleep(100);
  assert.notEqual(handle.app.exitCode ?? handle.app.signalCode, null, 'the old copy quit');
  handle = null;

  stage = 'replaced';
  const moved = await readFile(path.join(target, 'Contents', 'Info.plist'), 'utf8');
  assert.match(moved, new RegExp(`<string>${version.replaceAll('.', '\\.')}</string>`));
  assert.equal((await stat(movedExe)).size, (await stat(testBinary())).size);
  const flagged = execFileSync('/usr/bin/xattr', ['-lr', target], { encoding: 'utf8' });
  assert.doesNotMatch(flagged, /com\.apple\.quarantine/, 'the moved app keeps no quarantine flag');
  // A debug build keeps the source out of the user's Trash.
  assert.ok(existsSync(source), 'the source stays in a debug build');

  stage = 'started from Applications';
  let pids = [];
  for (let i = 0; i < 100 && !pids.length; i++) {
    pids = runningFrom(movedExe);
    if (!pids.length) await sleep(200);
  }
  assert.ok(pids.length, 'the moved app started');
  console.log(
    `PASS install location: replaced 0.0.1 with ${version} and restarted (pid ${pids[0]})`,
  );
} catch (error) {
  console.error(`FAIL install location at ${stage}`);
  throw error;
} finally {
  await handle?.stop({ force: true });
  for (const pid of runningFrom(movedExe)) {
    try {
      process.kill(Number(pid), 'SIGKILL');
    } catch {
      // It ended on its own in between.
    }
  }
  await sleep(500);
  await rm(root, { recursive: true, force: true });
  // The restarted copy keeps its web view data under the test bundle id.
  for (const kind of ['WebKit', 'Caches', 'HTTPStorages'])
    await rm(path.join(homedir(), 'Library', kind, bundleId), { recursive: true, force: true });
}
