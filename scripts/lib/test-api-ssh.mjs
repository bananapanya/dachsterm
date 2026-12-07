import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { chooseProfileMenu, showSidebarView } from '../native-workspace.mjs';

export async function testApiSsh({ page, docker, container, directory, invoke, setStage }) {
  // Only the container knows this name. The host's port mapping exposes SSH alone.
  docker([
    'exec',
    container,
    'sh',
    '-ec',
    'echo \'127.0.0.1 api-fixture.invalid\' >> /etc/hosts; mkdir -p /tmp/api-origin; echo \'{"origin":"OpenSSH"}\' > /tmp/api-origin/result.json; cp /tmp/api-origin/result.json /tmp/api-origin/measure.json',
  ]);
  docker([
    'exec',
    '-d',
    container,
    'sh',
    '-c',
    'exec python3 -u -m http.server 18081 --bind 127.0.0.1 --directory /tmp/api-origin >/tmp/measure-http.log 2>&1',
  ]);
  const url = 'http://api-fixture.invalid:18081/result.json';
  await expect
    .poll(() =>
      docker([
        'exec',
        container,
        'python3',
        '-c',
        "import socket; s=socket.socket(); print(s.connect_ex(('127.0.0.1',18081))); s.close()",
      ]).trim(),
    )
    .toBe('0');
  await showSidebarView(page, '연결');
  await chooseProfileMenu(page, page.locator('.profile-card').first(), '요청 보내기');
  const editor = page.getByTestId('api-url').getByRole('textbox');
  await editor.focus();
  await editor.press('Control+a');
  await page.keyboard.insertText(url);
  const response = page.getByRole('region', { name: '응답', exact: true });
  await expect(response).toHaveCount(0);
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(response).toContainText('200 OK');
  await expect(response).toContainText('OpenSSH');
  console.log(
    'PASS unsaved request from a connected session reaches a server-only DNS name over OpenSSH',
  );
  setStage('save SSH request to collection');
  const dir = path.join(directory, 'requests');
  await mkdir(dir);
  const root = await invoke('api_collection_create', { root: dir, name: 'fixture' });
  await page.getByRole('button', { name: '저장 옵션' }).click();
  await page.getByRole('menuitem', { name: '다른 이름으로 저장…' }).click();
  const dialog = page.getByRole('dialog', { name: '다른 이름으로 저장' });
  await dialog.getByRole('combobox', { name: '컬렉션', exact: true }).selectOption(root);
  await dialog.getByRole('textbox').fill('서버 확인');
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog).toBeHidden();
  const doc = JSON.parse(await readFile(path.join(dir, '서버 확인.req.json'), 'utf8'));
  assert.equal(doc.url, url);
  assert.ok(doc.settings.origin && doc.settings.origin !== 'local');
  console.log('PASS collection save preserves the remote origin and URL');
  setStage('receive a forwarded mock request over OpenSSH');
  const name = 'ssh-mock';
  setStage('save HTTP mock definition');
  await invoke('api_mock_save', {
    root,
    name,
    document: {
      format: 1,
      routes: [
        {
          method: 'GET',
          path: '/probe/:id',
          rules: [{ responses: [{ body: 'ok {{request.path.id}}' }] }],
        },
      ],
    },
  });
  setStage('start HTTP mock with remote forwarding');
  await invoke('api_mock_start', { root, name, options: { profileId: doc.settings.origin } });
  try {
    const { remotePort } = await invoke('api_mock_status', { root, name });
    assert.ok(remotePort > 0);
    setStage('call forwarded mock from OpenSSH');
    const result = docker([
      'exec',
      container,
      'python3',
      '-c',
      'import sys, urllib.request; print(urllib.request.urlopen(sys.argv[1],timeout=5).read().decode())',
      'http://127.0.0.1:' + remotePort + '/probe/17',
    ]);
    assert.equal(result.trim(), 'ok 17');
  } finally {
    await invoke('api_mock_stop', { root, name });
  }
  assert.equal(await invoke('api_mock_status', { root, name }), null);
  console.log('PASS remote SSH forwarding reaches the app mock and stops with the listener');
  setStage('check SSH source and measure the independent HTTP server over a local forward');
  await page
    .locator('.api-request-shell:visible')
    .getByRole('button', { name: '보내기 옵션' })
    .click();
  await page.getByRole('menuitem', { name: '이 요청으로 API 성능 테스트…' }).click();
  const measurement = page.getByTestId('api-server-measure').filter({ visible: true });
  const run = measurement.getByRole('button', { name: '실행', exact: true });
  await expect(
    measurement.getByRole('status').filter({ hasText: '이 요청에는 SSH 연결이 필요합니다.' }),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  console.log(
    'PASS a saved SSH-only request cannot silently run an HTTP performance test from the local PC',
  );

  const connectionId = await page
    .locator('.terminal-pane[data-connection-id]')
    .first()
    .getAttribute('data-connection-id');
  const tunnel = await invoke('tunnel_start', {
    id: connectionId,
    config: {
      id: randomUUID(),
      profileId: doc.settings.origin,
      name: 'HTTP measurement fixture',
      kind: 'local',
      port: 0,
      host: 'api-fixture.invalid',
      targetPort: 18081,
      autoStart: false,
    },
  });
  try {
    const status = (await invoke('tunnel_list')).find((row) => row.id === tunnel);
    assert.ok(status?.port > 0);
    const destination = 'http://127.0.0.1:' + status.port + '/measure.json';
    await showSidebarView(page, 'API');
    await page.getByRole('button', { name: '새 API 요청', exact: true }).click();
    const draft = page.locator('.api-request-shell:visible');
    await draft.getByTestId('api-url').getByRole('textbox').focus();
    await page.keyboard.insertText(destination);
    await draft.getByRole('button', { name: '보내기 옵션' }).click();
    await page.getByRole('menuitem', { name: '이 요청으로 API 성능 테스트…' }).click();
    await expect(measurement.getByRole('region', { name: '선택한 요청' })).toContainText(
      destination,
    );
    await measurement.getByRole('spinbutton', { name: '요청 수', exact: true }).fill('3');
    await measurement.getByRole('spinbutton', { name: '동시 요청 수', exact: true }).fill('2');
    await run.click();
    await expect(
      measurement.getByRole('table', { name: '요청별 측정 결과' }).locator('tbody tr'),
    ).toHaveCount(3);
    const log = docker(['exec', container, 'cat', '/tmp/measure-http.log']);
    assert.equal(
      log.split('\n').filter((line) => line.includes('"GET /measure.json HTTP/1.1" 200')).length,
      3,
    );
    console.log(
      'PASS three real HTTP measurement samples through the OpenSSH local forward match three successful independent server requests',
    );
  } finally {
    await invoke('tunnel_stop', { id: tunnel });
  }
  setStage('send through saved SSH profile without a terminal');
  await page.getByRole('button', { name: 'OpenSSH 테스트 탭 닫기', exact: true }).click();
  await showSidebarView(page, '연결');
  await chooseProfileMenu(page, page.locator('.profile-card').first(), '요청 보내기');
  const active = page.locator('.pane-cell.focused');
  const draft = active.getByTestId('api-url').getByRole('textbox');
  await draft.focus();
  await draft.press('Control+a');
  await page.keyboard.insertText(url);
  await active.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(active.getByRole('region', { name: '응답', exact: true })).toContainText('OpenSSH');
  console.log('PASS saved SSH origin logs in and sends after closing the terminal');
}
