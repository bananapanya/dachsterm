import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
const name = `dachsterm-probe-${randomUUID()}`;
const measureHttp = process.argv.includes('--http');
const httpFixture = `${name}-http`;
const env = {
  ...process.env,
  PATH: `${path.join(homedir(), '.cargo', 'bin')}${path.delimiter}${process.env.PATH}`,
};
function capture(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 30_000 });
  if (result.status !== 0) throw new Error(`Docker operation failed: ${args[0]}`);
  return result.stdout.trim();
}
async function run(command, args, options = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', env, ...options });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} exited ${code}`)),
    );
  });
}
async function waitForFixture(args, label) {
  for (let i = 0; i < 60; i++) {
    if (spawnSync('docker', args, { stdio: 'ignore', timeout: 3000 }).status === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${label} startup timeout`);
}
let created = false;
let httpCreated = false;
try {
  const profile = measureHttp ? ['--release'] : [];
  await run('cargo', ['build', ...profile, '--locked', '-p', 'dachsterm-ssh-probe']);
  await run('docker', ['build', '-t', 'dachsterm-openssh-probe', 'tests/openssh']);
  capture([
    'run',
    '-d',
    '--rm',
    '--name',
    name,
    '--label',
    'app.dachsterm.purpose=phase0-probe',
    '-p',
    '127.0.0.1::22',
    '--tmpfs',
    '/run/probe:rw,noexec,nosuid,mode=0700',
    'dachsterm-openssh-probe',
  ]);
  created = true;
  await waitForFixture(['exec', name, 'test', '-f', '/run/probe/ready'], 'OpenSSH');
  if (measureHttp) {
    await run('docker', [
      'build',
      '-f',
      'tests/openssh/http.Dockerfile',
      '-t',
      'dachsterm-probe-http',
      'tests/openssh',
    ]);
    // Only sshd's container can reach this loopback endpoint. Publish no HTTP ports.
    await run('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      httpFixture,
      '--network',
      `container:${name}`,
      'dachsterm-probe-http',
    ]);
    httpCreated = true;
    await waitForFixture(
      ['exec', httpFixture, 'wget', '-qO', '/dev/null', 'http://127.0.0.1:9080/small'],
      'HTTP',
    );
    env.DACHSTERM_PROBE_HTTP_CERT = capture(['exec', httpFixture, 'cat', '/dev/shm/http.pem']);
  }
  env.DACHSTERM_PROBE_PORT = capture(['port', name, '22/tcp']).split(':').at(-1);
  const inputs = [
    ['PASSWORD', 'password'],
    ['HOST_KEY', 'host.pub'],
  ];
  if (!measureHttp)
    inputs.push(
      ['PASSPHRASE', 'passphrase'],
      ['PLAIN_KEY', 'plain'],
      ['ENCRYPTED_KEY', 'encrypted'],
      ['RSA_HOST_KEY', 'host_rsa.pub'],
    );
  for (const [key, file] of inputs)
    env[`DACHSTERM_PROBE_${key}`] = capture(['exec', name, 'cat', `/run/probe/${file}`]);
  // Secrets exist only in the ephemeral fixture and this process/child environment; never print them.
  await run(
    path.resolve(
      process.env.CARGO_TARGET_DIR ?? 'target',
      measureHttp ? 'release' : 'debug',
      `dachsterm-ssh-probe${process.platform === 'win32' ? '.exe' : ''}`,
    ),
    measureHttp ? ['--http'] : [],
    { timeout: 180_000 },
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  try {
    if (httpCreated) capture(['rm', '-f', httpFixture]);
  } finally {
    if (created) {
      capture(['rm', '-f', name]);
      console.log('PASS fixture removed (keys, credentials and remote files destroyed)');
    }
  }
  for (const key of Object.keys(env)) if (key.startsWith('DACHSTERM_PROBE_')) delete env[key];
}
