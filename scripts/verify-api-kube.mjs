// With a running kind/SSH fixture with metrics-server, check the real persisted load timeline.
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import { docker, kubeFixture, kubeScreen } from './lib/kube-native.mjs';
import { testApiLoad } from './lib/test-api-load.mjs';
const cluster = process.env.DACHSTERM_KUBE_FIXTURE ?? 'ap12-observe';
const namespace = 'kube-system';
const fixture = kubeFixture(cluster, 'status');
const temp = await mkdtemp(path.join(tmpdir(), 'dachsterm-api-kube-'));
let app;
try {
  const original = process.env.DACHSTERM_TEST_BINARY ?? 'target/debug/dachsterm.exe';
  const executable = process.platform === 'win32' ? path.join(temp, 'dachsterm.exe') : original;
  if (executable !== original) await copyFile(original, executable);
  app = await launchNativeApp({ executable, directory: temp });
  const { page } = app;
  page.setDefaultTimeout(20_000);
  const screen = kubeScreen(page, Number(fixture.SSH_PORT));
  const name = 'Kind API observer';
  await screen.addSession(name, 'probe', 'kubernetes');
  const profile = await screen.savedProfile(name);
  await screen.connect(name, docker(['exec', fixture.SSH_CONTAINER, 'cat', '/run/probe/password']));
  await screen.invoke('kube_save', {
    id: await screen.connectionId(),
    kube: {
      kubectl: '/opt/kube/bin/kubectl',
      kubeconfig: '/opt/kube/config',
      context: 'kind-' + cluster,
      namespace,
      operate: false,
    },
  });
  const dir = path.join(temp, 'collection');
  await mkdir(dir);
  const root = await screen.invoke('api_collection_create', { root: dir, name: '관측' });
  await page.evaluate(() => window.dispatchEvent(new Event('dachsterm-api-changed')));
  const record = await testApiLoad(page, root, profile.id, namespace);
  const rows = record.events
    .flatMap((p) => p.observers ?? [])
    .filter((s) => s.profileId === profile.id && s.namespace === namespace);
  const pod = rows
    .flatMap((s) => s.pods)
    .find(
      (p) => p.name.startsWith('coredns-') && typeof p.cpuMillis === 'number' && p.memoryBytes > 0,
    );
  assert.ok(
    pod,
    `expected a real CoreDNS CPU and memory sample; received ${rows.length} namespace samples, last pod count ${rows.at(-1)?.pods?.length}, error ${rows.at(-1)?.podError ?? ''}`,
  );
  const args = [
    'exec',
    fixture.SSH_CONTAINER,
    '/opt/kube/bin/kubectl',
    '--kubeconfig',
    '/opt/kube/config',
    '--context',
    'kind-' + cluster,
    '-n',
    namespace,
  ];
  const status = JSON.parse(docker([...args, 'get', 'pod', pod.name, '-o', 'json'])).status;
  const restarts = [
    ...(status.initContainerStatuses ?? []),
    ...(status.containerStatuses ?? []),
  ].reduce((n, c) => n + c.restartCount, 0);
  assert.equal(pod.restarts, restarts);
  console.log(
    `PASS kind ${namespace}/${pod.name} CPU ${pod.cpuMillis}m · memory ${pod.memoryBytes} bytes · restarts ${pod.restarts} (verified with kubectl)`,
  );
} finally {
  if (app) await app.stop({ force: true });
  await rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => {});
}
