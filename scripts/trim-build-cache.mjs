// Cargo never deletes a build it replaced, so target/debug grows by many GB a day. Once it passes the
// limit, delete this workspace's oldest builds. `npm run tauri` and the gates run this first.
// Other crates stay, since they are rarely rebuilt. So do the files directly in target/debug: the app
// may be running from there.
import { execFileSync } from 'node:child_process';
import { lstat, readdir, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const GB = 1024 ** 3;
const limit = Number(process.env.DACHSTERM_BUILD_CACHE_GB || 20) * GB;
// Going well under the limit keeps the next runs from deleting again.
const goal = limit * 0.7;
// A build this recent may be the one another terminal is working on.
const restMs = 60 * 60 * 1000;
const debug = path.resolve(process.env.CARGO_TARGET_DIR || 'target', 'debug');

const list = (folder) => readdir(folder, { withFileTypes: true }).catch(() => []);

async function sizeOf(file) {
  const info = await lstat(file).catch(() => null);
  if (!info) return 0;
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const entry of await list(file)) total += await sizeOf(path.join(file, entry.name));
  return total;
}

function building() {
  try {
    if (process.platform === 'win32')
      return /^"(cargo|rustc|clippy-driver)\.exe"/im.test(
        execFileSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true }),
      );
    return /^(.*\/)?(cargo|rustc|clippy-driver)$/m.test(
      execFileSync('/bin/ps', ['-axo', 'comm='], { encoding: 'utf8' }),
    );
  } catch {
    // Not knowing is treated as a build in progress.
    return true;
  }
}

/** The crate names Cargo gives this workspace's own files. */
function ownCrates() {
  const bin = path.join(homedir(), '.cargo', 'bin');
  const metadata = execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return new Set(
    JSON.parse(metadata).packages.flatMap((pkg) =>
      pkg.targets.map((target) => target.name.replaceAll('-', '_')),
    ),
  );
}

/** Files of one build, `<crate>-<hash>` with or without `lib` and an extension, deleted together. */
async function builds() {
  const own = ownCrates();
  const found = new Map();
  for (const folder of ['incremental', 'deps', 'examples'])
    for (const entry of await list(path.join(debug, folder))) {
      const [, crate, hash] = /^(.+)-([0-9a-z]{13,16})(?:\.|$)/.exec(entry.name) ?? [];
      const name = crate?.replaceAll('-', '_');
      if (!name || !(own.has(name) || own.has(name.replace(/^lib/, '')))) continue;
      const file = path.join(debug, folder, entry.name);
      const info = await lstat(file).catch(() => null);
      if (!info) continue;
      const key = `${folder}/${hash}`;
      const build = found.get(key) ?? { files: [], size: 0, used: 0 };
      build.files.push(file);
      build.size += await sizeOf(file);
      build.used = Math.max(build.used, info.mtimeMs);
      found.set(key, build);
    }
  return [...found.values()].sort((a, b) => a.used - b.used);
}

async function remove(file) {
  try {
    // A folder goes out of Cargo's sight first, so that no build starts from half of it.
    const gone = path.join(path.dirname(file), `.trim-${path.basename(file)}`);
    await rename(file, gone);
    await rm(gone, { recursive: true, force: true });
    return true;
  } catch {
    // In use, such as the running app's own executable: the next run tries again.
    return false;
  }
}

async function main() {
  if (process.env.CI) return;
  if (!(limit > 0)) throw new Error('DACHSTERM_BUILD_CACHE_GB is not a number above 0');
  // What an interrupted run left behind.
  for (const folder of ['incremental', 'deps', 'examples'])
    for (const entry of await list(path.join(debug, folder)))
      if (entry.name.startsWith('.trim-'))
        await rm(path.join(debug, folder, entry.name), { recursive: true, force: true });

  const before = await sizeOf(debug);
  if (before <= limit) return;
  if (building()) return console.log('Build cache: over the limit, but a build is running.');
  let size = before;
  for (const build of await builds()) {
    if (size <= goal || build.used > Date.now() - restMs) break;
    for (const file of build.files) {
      const bytes = await sizeOf(file);
      if (await remove(file)) size -= bytes;
    }
  }
  const gb = (bytes) => (bytes / GB).toFixed(1);
  console.log(`Build cache: ${gb(before)} GB, now ${gb(size)} GB (limit ${gb(limit)} GB).`);
}

// Never stops the build it runs before.
await main().catch((error) => console.warn(`Build cache not trimmed: ${error.message}`));
