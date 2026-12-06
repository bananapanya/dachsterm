// The ConPTY host the Windows app ships beside its executable (src-tauri/conpty/conpty.json).
// `--check` (default) compares the committed files with the pinned SHA-256 values and, on Windows,
// requires a valid Microsoft Authenticode signature. `--fetch` downloads the pinned NuGet package
// again from nuget.org and replaces the files after the same checks. `--update` takes the version in
// the manifest as new: it records the package's hashes instead of requiring them.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const folder = path.resolve('src-tauri/conpty');
const manifestPath = path.join(folder, 'conpty.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const mode = process.argv.includes('--update')
  ? 'update'
  : process.argv.includes('--fetch')
    ? 'fetch'
    : 'check';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex').toUpperCase();

/** Windows only: the file's Authenticode signer must be Microsoft and the signature valid. */
function checkSigner(file) {
  if (process.platform !== 'win32') return;
  const script =
    '$s = Get-AuthenticodeSignature -LiteralPath $env:CONPTY_FILE; "$($s.Status)|$($s.SignerCertificate.Subject)"';
  // Started from PowerShell 7, as the CI step is, PSModulePath lists PowerShell 7's own modules
  // first, and Windows PowerShell then fails to load Get-AuthenticodeSignature from them. Without
  // the variable it uses its own.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'),
  );
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...env, CONPTY_FILE: file },
    },
  );
  const [status, subject] = (result.stdout ?? '').trim().split('|');
  if (status !== 'Valid' || subject !== manifest.signer)
    throw new Error(
      `${path.basename(file)}: signature ${status}, signer ${subject}` +
        (result.stderr?.trim() ? `\n${result.stderr.trim()}` : ''),
    );
}

async function checkFile(name, file) {
  const actual = sha256(await readFile(file));
  if (mode === 'update') manifest.files[name].sha256 = actual;
  else if (actual !== manifest.files[name].sha256)
    throw new Error(`${name}: SHA-256 ${actual} differs from ${manifest.files[name].sha256}`);
  checkSigner(file);
}

if (mode === 'check') {
  for (const name of Object.keys(manifest.files)) await checkFile(name, path.join(folder, name));
  console.log(`PASS ${manifest.package} ${manifest.version}: files match the pinned hashes`);
} else {
  const id = manifest.package.toLowerCase();
  const url = `https://api.nuget.org/v3-flatcontainer/${id}/${manifest.version}/${id}.${manifest.version}.nupkg`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const nupkg = Buffer.from(await response.arrayBuffer());
  const actual = sha256(nupkg);
  if (mode === 'update') manifest.nupkgSha256 = actual;
  else if (actual !== manifest.nupkgSha256)
    throw new Error(`package SHA-256 ${actual} differs from ${manifest.nupkgSha256}`);
  const work = await mkdtemp(path.join(tmpdir(), 'dachsterm-conpty-'));
  try {
    const archive = path.join(work, 'package.zip');
    await writeFile(archive, nupkg);
    // bsdtar reads zip archives on Windows 10+ and macOS.
    const unpacked = spawnSync('tar', ['-xf', archive, '-C', work], { windowsHide: true });
    if (unpacked.status !== 0) throw new Error('could not unpack the package');
    for (const [name, entry] of Object.entries(manifest.files)) {
      const source = path.join(work, ...entry.from.split('/'));
      await checkFile(name, source);
      await copyFile(source, path.join(folder, name));
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  manifest.url = url;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`PASS ${manifest.package} ${manifest.version} from ${url}`);
}
