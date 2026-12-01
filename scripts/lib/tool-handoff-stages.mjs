// What a port check hands on (IX.6) in the built app: a row to a route trace and to a tunnel on
// this PC, and a saved session to the port check. Runs inside test-port-tools-native while the
// terminal of `session` is connected, because the tunnel runs over that terminal's connection.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import net from 'node:net';

/** Sends one line through the tunnel and gives back what the echo service returned. */
function echoed(port, text) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.setTimeout(10000, () => socket.destroy(new Error('the tunnel did not answer')));
    socket.once('error', reject);
    socket.once('data', (bytes) => {
      socket.destroy();
      resolve(bytes.toString());
    });
    socket.write(text);
  });
}

export async function handoffStages(context) {
  const { region, button, status, pageOf, invoke, openTool, closeTool, pick, submit } = context;
  const { rowOf, finished, session, targetIp, OPEN } = context;
  const page = pageOf();
  const runningTo = async (host, port) =>
    (await invoke('tunnel_list')).filter(
      (t) => t.status === 'running' && t.host === host && t.targetPort === port,
    );

  await openTool(OPEN);
  await pick(OPEN, session);
  await expect(status(OPEN)).toContainText('터미널 연결을 함께', { timeout: 20000 });
  // 8001 echoes and 8002 refuses at once, so nothing is left waiting on the terminal's connection.
  await submit(OPEN, targetIp, '8001,8002');
  await finished(OPEN, 2);

  // A row that is not open: the trace is shown for that row and waits for its button.
  await rowOf(OPEN, targetIp, 8002).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '이 포트를 내 PC로 열기' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '경로 추적으로 보기' }).click();
  const trace = region(OPEN).getByRole('region', { name: '경로 추적', exact: true });
  await expect(trace).toContainText(`${session} → ${targetIp}:8002`);
  await expect(trace.getByRole('button', { name: '실행', exact: true })).toBeEnabled();
  await expect(trace.locator('tbody tr')).toHaveCount(0);
  await expect(trace).not.toContainText('추적 중');
  await trace.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(trace).toHaveCount(0);
  console.log('PASS a row that is not open leads to a route trace that has not started');

  // An open row: the window is filled, and the tunnel starts only from its button.
  await rowOf(OPEN, targetIp, 8001).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '경로 추적으로 보기' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '이 포트를 내 PC로 열기' }).click();
  const dialog = page.getByRole('dialog', { name: '서버 포트 열기' });
  await expect(dialog.locator('.forward-port-link')).toContainText(`${targetIp}:8001`);
  assert.deepEqual(await runningTo(targetIp, 8001), [], 'a tunnel started without being asked');
  await dialog.getByRole('button', { name: '터널 열기', exact: true }).click();
  const running = dialog.getByRole('region', { name: '실행 중인 임시 터널' });
  await expect(running).toContainText(`${targetIp}:8001`, { timeout: 20000 });
  const [tunnel] = await runningTo(targetIp, 8001);
  assert.ok(tunnel, 'the tunnel is not running');
  assert.equal(await echoed(tunnel.port, 'ix6\n'), 'ix6\n');
  await running.getByRole('button', { name: '중지', exact: true }).click();
  await expect.poll(async () => (await runningTo(targetIp, 8001)).length).toBe(0);
  await dialog.getByRole('button', { name: '대화상자 닫기', exact: true }).click();
  await expect(dialog).toBeHidden();
  console.log('PASS an open row opens on this PC through the terminal, once its button is pressed');

  // A saved session: its host fills the target, the source is this PC, and nothing is checked.
  // The sidebar went to the file view when the terminal connected.
  await page.locator('#sidebar-tab-connections').click();
  await page.locator('.profile-target').filter({ hasText: session }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '포트 개통 확인…' }).click();
  await expect(region(OPEN).getByLabel('대상', { exact: true })).toHaveValue('127.0.0.1');
  await expect(region(OPEN).getByRole('radio', { name: '로컬', exact: true })).toBeChecked();
  await expect(button(OPEN, '점검')).toBeEnabled();
  await expect(rowOf(OPEN, targetIp, 8001)).toHaveCount(1);
  await expect(rowOf(OPEN, '127.0.0.1', 8001)).toHaveCount(0);
  await closeTool(OPEN);
  console.log('PASS a saved session fills the port check with its host and checks nothing');
}
