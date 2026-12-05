// The ConPTY host the Windows app ships beside its executable (src-tauri/conpty), in the built app
// (WebView2). A Windows PowerShell tab must run under the OpenConsole.exe the app started, and a
// program there that asks the terminal `ESC]7501;?` in raw mode, as Claude Code does, must receive
// the app's reply: the system's console host does not pass it on. A Command Prompt whose prompt is
// wider than the pane after a resize keeps it whole. Closing the tab ends that host, and so does
// closing the app.
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp, testBinary } from './lib/native-app.mjs';

if (process.platform !== 'win32') throw new Error('Windows WebView2 is required.');
const folder = path.dirname(testBinary());
for (const name of ['conpty.dll', 'OpenConsole.exe'])
  if (!existsSync(path.join(folder, name)))
    throw new Error(`${name} is not beside the app; build it with npm run tauri -- build`);

const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-conpty-'));
const probe = path.join(directory, 'osc-probe.js');
writeFileSync(
  probe,
  [
    'process.stdin.setRawMode(true);',
    "let got = '';",
    "const done = (result) => { console.log('OSC7501=' + result); process.exit(0); };",
    "process.stdin.on('data', (data) => { got += data.toString('latin1');",
    "  if (got.includes('\\x1b]7501;?')) done('reply'); });",
    "setTimeout(() => done('none'), 5000);",
    "process.stdout.write('\\x1b]7501;?\\x1b\\\\');",
  ].join('\n'),
);

/** OpenConsole.exe processes whose parent is `pid`. */
function hostsOf(pid) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `@(Get-CimInstance Win32_Process -Filter "Name='OpenConsole.exe' AND ParentProcessId=${pid}" | ForEach-Object ProcessId) -join ','`,
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  return result.stdout.trim().split(',').filter(Boolean).map(Number);
}
const running = (pid) =>
  spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FI', 'IMAGENAME eq OpenConsole.exe', '/NH'], {
    encoding: 'utf8',
    windowsHide: true,
  }).stdout.includes(` ${pid} `);

let opened;
try {
  opened = await launchNativeApp({ directory });
  const { page, app } = opened;
  const open = async () => {
    await page.locator('.local-targets').getByTitle('Windows PowerShell 새 터미널 열기').click();
    const pane = page.getByRole('region', { name: 'Windows PowerShell 터미널', exact: true });
    await expect(pane.locator('.xterm-accessibility-tree')).toContainText(/\S/, {
      timeout: 15000,
    });
    return pane;
  };
  const run = async (pane, text) => {
    const input = pane.locator('.xterm-helper-textarea');
    await input.focus();
    await input.evaluate((element, value) => {
      const data = new DataTransfer();
      data.setData('text/plain', value);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, text);
    await input.press('Enter');
  };
  const pane = await open();
  await run(pane, "Write-Output ('HOST' + '_READY')");
  await expect(pane.locator('.xterm-accessibility-tree')).toContainText('HOST_READY', {
    timeout: 15000,
  });
  const hosts = hostsOf(app.pid);
  expect(hosts.length, 'the tab runs under the bundled OpenConsole.exe').toBeGreaterThan(0);
  console.log(`PASS the PowerShell tab runs under OpenConsole.exe (${hosts.join(', ')})`);

  await run(pane, `& '${process.execPath}' '${probe}'`);
  await expect(pane.locator('.xterm-accessibility-tree')).toContainText(/OSC7501=\w+/, {
    timeout: 15000,
  });
  const answer = (await pane.locator('.xterm-accessibility-tree').innerText()).match(
    /OSC7501=(\w+)/,
  )[1];
  expect(answer, "the program receives the app's OSC 7501 reply").toBe('reply');
  console.log("PASS a raw-mode program receives the app's OSC 7501 reply");

  // On a resize this host reflows the line with the cursor and does not draw the screen again, so
  // the app's terminal must reflow that line too: otherwise a prompt wider than the pane is cut off
  // on screen while cmd goes on typing after its wrapped end. Hangul puts wide cells in that part.
  const cmd = page.getByRole('region', { name: '명령 프롬프트 터미널', exact: true });
  await page.locator('.local-targets').getByTitle('명령 프롬프트 새 터미널 열기').click();
  await expect(cmd.locator('.xterm-accessibility-tree')).toContainText('>', { timeout: 15000 });
  const deep = path.join(directory, `긴 폴더 ${'x'.repeat(24)}`);
  mkdirSync(deep);
  const flat = (text) => text.replace(/\s+/g, '');
  const shown = () => cmd.locator('.xterm-accessibility-tree').textContent().then(flat);
  await run(cmd, `cd /d "${deep}"`);
  await expect.poll(shown, { timeout: 15000 }).toContain(flat(`${deep}>`));
  const wide = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.setViewportSize({ width: Math.round(wide.width / 2), height: wide.height });
  // The pane fits after the window settles; the shell must hear the new size before typing.
  await page.waitForTimeout(1500);
  await run(cmd, 'echo WRAPPED_PROMPT');
  await expect.poll(shown, { timeout: 15000 }).toContain(flat(`${deep}>echo WRAPPED_PROMPT`));
  await page.setViewportSize(wide);
  await page.getByRole('button', { name: '명령 프롬프트 탭 닫기', exact: true }).click();
  console.log(
    'PASS a prompt wider than the pane after a resize stays whole before the next command',
  );

  await page.getByRole('button', { name: 'Windows PowerShell 탭 닫기', exact: true }).click();
  await expect.poll(() => hosts.filter(running), { timeout: 15000 }).toEqual([]);
  console.log('PASS closing the tab ends its OpenConsole.exe');

  await open();
  const last = hostsOf(app.pid);
  expect(last.length).toBeGreaterThan(0);
  await opened.stop();
  opened = undefined;
  expect(app.exitCode).toBe(0);
  await expect.poll(() => last.filter(running), { timeout: 15000 }).toEqual([]);
  console.log('PASS closing the app ends the OpenConsole.exe of an open tab');
} finally {
  await opened?.stop({ force: true });
  // WebView2's processes may still hold the profile for a moment after the app has ended.
  rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
