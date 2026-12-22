// Dot files on a real vsftpd, which leaves them out of its listings. Docker needed; the container
// listens on this computer only and is removed at the end.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import net from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';

const name = `dachsterm-vsftpd-${randomUUID()}`;
const password = randomBytes(32).toString('base64url');
const env = {
  ...process.env,
  PATH: `${path.join(homedir(), '.cargo', 'bin')}${path.delimiter}${process.env.PATH}`,
  DACHSTERM_FTP_PASSWORD: password,
  FTP_PASSWORD: password,
};

async function run(command, args, extra = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', env: { ...env, ...extra } });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${path.basename(command)} exited ${code}`)),
    );
  });
}
function docker(...args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 30_000, env });
  if (result.status !== 0) throw new Error(`Docker operation failed: ${args[0]}`);
  return result.stdout.trim();
}
const listen = async (port) => {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
};
/** vsftpd names its data ports itself, so they need the same numbers outside the container. */
async function passiveRange(count) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const first = 20000 + Math.floor(Math.random() * 20000);
    const held = await Promise.allSettled(
      Array.from({ length: count }, (_, i) => listen(first + i)),
    );
    const open = held.filter((result) => result.status === 'fulfilled');
    await Promise.all(open.map(({ value }) => new Promise((resolve) => value.close(resolve))));
    if (open.length === count) return [first, first + count - 1];
  }
  throw new Error('No free passive port range');
}
const greets = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    const end = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1000, () => end(false));
    socket.once('data', (data) => end(data.toString().startsWith('220')));
    socket.once('error', () => end(false));
    socket.once('close', () => end(false));
  });

try {
  if (!process.argv.includes('--reuse-build'))
    await run('cargo', ['build', '-p', 'dachsterm', '--example', 'ftp_probe', '--locked']);
  await run('docker', ['build', '-q', '-t', 'dachsterm-vsftpd-probe', 'tests/vsftpd']);
  const [first, last] = await passiveRange(40);
  // As process 1, vsftpd soon hangs up on new connections; `--init` puts another one there.
  docker(
    ...['run', '-d', '--init', '--name', name, '-p', '127.0.0.1::21'],
    ...['-p', `127.0.0.1:${first}-${last}:${first}-${last}`],
    ...['-e', 'FTP_PASSWORD', '-e', `PASSIVE_FIRST=${first}`, '-e', `PASSIVE_LAST=${last}`],
    'dachsterm-vsftpd-probe',
  );
  const port = Number(docker('port', name, '21/tcp').split(':').at(-1));
  for (let i = 0; !(await greets(port)); i++) {
    if (i === 40) throw new Error('vsftpd startup timeout');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const target = path.resolve(process.env.CARGO_TARGET_DIR ?? 'target');
  const probe = process.platform === 'win32' ? 'ftp_probe.exe' : 'ftp_probe';
  await run(path.join(target, 'debug/examples', probe), [], {
    DACHSTERM_FTP_HIDING_PORT: String(port),
  });
  // Asked of the disk, not of the FTP server that hides these names.
  const left = docker('exec', name, 'find', '/srv/fixture', '-name', '*.dachsterm-*');
  if (left) throw new Error(`Temporary files left on the server:\n${left}`);
  console.log('PASS no temporary files left on the server');
} finally {
  spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
}
