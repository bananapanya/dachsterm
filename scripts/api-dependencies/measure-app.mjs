// After npm run build, compare the same release app entry point and web assets for every candidate.
// Optional AP_PROBE_RELEASE_CACHE points to a release/ directory to COPY compiler artifacts from.
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { measureCandidates } from './measure.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const dist = path.join(root, 'dist');
if (!existsSync(path.join(dist, 'index.html'))) throw new Error('Run npm run build first');
const tempRoot = realpathSync(tmpdir());
const snapshot = mkdtempSync(path.join(tempRoot, 'dachsterm-ap-size-'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const read = (name) => readFileSync(path.join(snapshot, name), 'utf8').replaceAll('\r\n', '\n');
const write = (name, text) => writeFileSync(path.join(snapshot, name), text);

function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2) throw new Error(`Expected a single ${from} in snapshot`);
  return source.replace(from, () => to);
}

function packageVersions(lock) {
  return [...lock.matchAll(/^\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/gm)].map(
    (match) => `${match[1]}@${match[2]}`,
  );
}

try {
  const rev = git('rev-parse', 'HEAD');
  console.log('Product source', rev);
  const tar = path.join(snapshot, 'sources.tar');
  git(
    'archive',
    '--format=tar',
    '--output',
    tar,
    rev,
    '--',
    'Cargo.toml',
    'Cargo.lock',
    'rust-toolchain.toml',
    'vendor',
    'crates',
    'src',
    'src-tauri',
    'licenses',
  );
  execFileSync('tar', ['-xf', tar], { cwd: snapshot });
  cpSync(dist, path.join(snapshot, 'dist'), { recursive: true });
  // build.rs needs the platform's bundled resources and config. Keep the full product crate.
  const probe = path.join(snapshot, 'probe');
  mkdirSync(path.join(probe, 'src'), { recursive: true });
  let manifest = readFileSync(path.join(import.meta.dirname, 'Cargo.toml'), 'utf8').replaceAll(
    '\r\n',
    '\n',
  );
  manifest = replaceOnce(manifest, '[workspace]\n', '');
  const appManifest = read('src-tauri/Cargo.toml');
  const tauriVersion = /^tauri = \{ version = "(=[^"]+)"/m.exec(appManifest)?.[1];
  if (!tauriVersion) throw new Error('Product Tauri version missing');
  write(
    'probe/Cargo.toml',
    replaceOnce(
      manifest,
      '[dependencies]',
      `[dependencies]\ndachsterm = { path = "../src-tauri" }\ntauri = { version = "${tauriVersion}", features = ["custom-protocol"] }`,
    ),
  );
  write(
    'Cargo.toml',
    replaceOnce(read('Cargo.toml'), 'members = ["src-tauri",', 'members = ["probe", "src-tauri",'),
  );
  const productMain = read('src-tauri/src/main.rs');
  const samples = readFileSync(path.join(import.meta.dirname, 'src/main.rs'), 'utf8');
  write('probe/src/samples.rs', replaceOnce(samples, 'fn main()', 'pub(super) fn check()'));
  write(
    'probe/src/main.rs',
    replaceOnce(
      productMain,
      'fn main() {',
      'mod samples;\nfn main() {\n    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--ap0-dependencies")) {\n        samples::check().expect("dependency check");\n        return;\n    }',
    ),
  );

  // Isolate all compiler output even when the caller exports a shared target directory.
  process.env.CARGO_TARGET_DIR = path.join(snapshot, 'target');
  const cache = process.env.AP_PROBE_RELEASE_CACHE;
  if (cache) {
    console.log('Copying release cache');
    for (const dir of ['.fingerprint', 'build', 'deps']) {
      cpSync(path.join(cache, dir), path.join(snapshot, 'target/release', dir), {
        recursive: true,
        preserveTimestamps: true,
        filter: (p) => !/^(?:lib)?dachsterm(?:[_.-]|$)/.test(path.basename(p)),
      });
    }
  }
  const original = packageVersions(read('Cargo.lock'));
  execFileSync('cargo', ['tree', '-p', 'api-dependency-probe', '--depth', '0'], { cwd: snapshot });
  const resolved = new Set(packageVersions(read('Cargo.lock')));
  const replaced = original.filter((p) => !resolved.has(p));
  if (replaced.length) throw new Error(`Product lock versions changed: ${replaced.join(', ')}`);
  console.log('Product lock preserved:', original.length, 'packages');
  measureCandidates(probe);
} finally {
  if (
    path.dirname(realpathSync(snapshot)) === tempRoot &&
    path.basename(snapshot).startsWith('dachsterm-ap-size-')
  ) {
    rmSync(snapshot, { recursive: true, force: true, maxRetries: 3 });
  }
}
