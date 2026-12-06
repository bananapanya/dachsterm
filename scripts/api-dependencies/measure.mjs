import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const cwd = import.meta.dirname;

function run(program, args, options = {}, expectedStatus = 0) {
  const result = spawnSync(program, args, {
    cwd,
    windowsHide: true,
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== expectedStatus) {
    throw new Error(`${path.basename(program)} failed (${result.status}): ${result.stderr}`);
  }
  return result.stdout;
}

function pfxFixture() {
  let openssl = process.env.AP_PROBE_OPENSSL ?? 'openssl';
  if (!process.env.AP_PROBE_OPENSSL && process.platform === 'win32') {
    const gitTools = run('git', ['--exec-path']).toString().trim();
    const bundled = path.resolve(gitTools, '../../../usr/bin/openssl.exe');
    if (existsSync(bundled)) openssl = bundled;
  }
  // Only the encrypted archive and a random password go to the child. Keep the PEM in memory.
  const env = { ...process.env, AP_PROBE_PFX_PASSWORD: randomBytes(32).toString('hex') };
  const pem = run(openssl, [
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:P-256',
    '-nodes',
    '-subj',
    '/CN=localhost',
    '-days',
    '1',
    '-keyout',
    '-',
  ]);
  try {
    const archive = run(
      openssl,
      [
        'pkcs12',
        '-export',
        '-name',
        'probe',
        '-keypbe',
        'AES-256-CBC',
        '-certpbe',
        'AES-256-CBC',
        '-macalg',
        'sha256',
        '-passout',
        'env:AP_PROBE_PFX_PASSWORD',
      ],
      { input: pem, env },
    );
    return { input: archive, env };
  } finally {
    pem.fill(0);
  }
}

const features = [
  '',
  'http2',
  'yaml-org',
  'yaml-saphyr',
  'histogram',
  'certificate',
  'pfx',
  'jsonpath',
  'xpath',
];
export function measureCandidates(directory, app = false) {
  const rust = run('rustc', ['-vV'], { cwd: directory }).toString().trim();
  console.log(rust);
  let baseline;
  for (const feature of features) {
    const args = ['build', '--release', '--locked', '--message-format=json-render-diagnostics'];
    const binary = app ? 'dachsterm' : 'api-dependency-probe';
    args.push('--bin', binary);
    const enabled = app ? ['tauri/custom-protocol'] : [];
    if (feature) enabled.push(app ? 'ap0-samples/' + feature : feature);
    if (enabled.length) args.push('--features', enabled.join(','));
    const messages = run('cargo', args, { cwd: directory, timeout: 1_200_000 })
      .toString()
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const executable = messages.find((m) => m.target?.name === binary && m.executable)?.executable;
    if (!executable) throw new Error('Cargo did not report the built probe');
    const fixture = feature === 'pfx' ? pfxFixture() : {};
    const output = run(
      executable,
      ['--ap0-dependencies'],
      { timeout: 30_000, ...fixture },
      app ? 42 : 0,
    );
    if (!app && output.toString().trim() !== 'ok')
      throw new Error('Probe verification did not finish');
    const bytes = statSync(executable).size;
    baseline ??= bytes;
    console.log(`${feature || 'baseline'}: ${bytes} bytes (+${bytes - baseline}), ok`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  measureCandidates(cwd);
  // The lock includes every optional candidate. Fail on advisories and warnings in that entire set.
  const result = spawnSync('cargo', ['audit', '--json', '--deny', 'warnings'], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180_000,
  });
  if (result.error) throw result.error;
  if (!result.stdout) throw new Error(`cargo audit failed: ${result.stderr}`);
  const audit = JSON.parse(result.stdout);
  if (audit.error || !audit.vulnerabilities || !audit.warnings)
    throw new Error('Incomplete audit report');
  const findings = [...audit.vulnerabilities.list, ...Object.values(audit.warnings).flat()];
  console.log(`audit: ${findings.length} findings; DB ${audit.database['last-commit']}`);
  for (const finding of findings)
    console.error(finding.package.name, finding.advisory?.id ?? finding.kind);
  if (result.status !== 0 || findings.length) process.exitCode = 1;
}
