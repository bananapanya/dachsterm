// Starts the built app with its WebView2 reachable over CDP, or on macOS through the debug
// build's test channel (mac-page.mjs) with the same page shape. Native scripts use this instead
// of starting the app and connecting to it themselves.
import { chromium } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** The debug build, or the one `DACHSTERM_TEST_BINARY` names. */
export const testBinary = () =>
  process.env.DACHSTERM_TEST_BINARY ??
  path.resolve(
    process.env.CARGO_TARGET_DIR ?? 'target',
    'debug',
    process.platform === 'win32' ? 'dachsterm.exe' : 'dachsterm',
  );

/**
 * `directory` isolates the app's data and WebView profile from the user's. `visible` is for a
 * person, or for a real pointer, which reaches only a window on screen. `env` adds to the app's
 * environment, and `stderr` receives what the app writes there. `stop()` closes the app as a user would and kills it only if it does not end;
 * `stop({ force: true })` kills it at once with its children, as a crash would.
 *
 * The app reopens the last work at start; a script that restarts the app with the same data would
 * find its tabs back. That setting is turned off on the first start of a data folder unless
 * `lastWork` is true, so it holds from the next start on (the first start has no last work).
 */
export async function launchNativeApp(options) {
  const opened = await launchPage(options);
  if (!options.lastWork) await lastWorkOff(opened.page);
  return opened;
}

/** Turns off reopening the last work at start, for scripts that restart the app themselves. */
export async function lastWorkOff(page) {
  await page.evaluate(() => {
    if (!localStorage.getItem('dachsterm.lastWork.start'))
      localStorage.setItem('dachsterm.lastWork.start', 'off');
  });
}

/**
 * Starts the Windows app and waits for its CDP endpoint, without connecting to it. Playwright keeps
 * every IPC response in the page's process, so a memory measurement connects by itself.
 */
export async function startWindowsApp({
  executable = testBinary(),
  directory,
  visible = false,
  env = {},
  stderr,
}) {
  if (process.platform !== 'win32') throw new Error('Windows WebView2 or macOS is required.');
  if (!existsSync(executable)) throw new Error(`The app is not built: ${executable}`);
  const port = await freePort();
  const app = spawn(path.resolve(executable), [], {
    stdio: ['ignore', 'ignore', stderr ? 'pipe' : 'ignore'],
    windowsHide: !visible,
    env: {
      ...process.env,
      DACHSTERM_TEST_DATA_DIR: directory,
      DACHSTERM_TEST_CDP_PORT: String(port),
      WEBVIEW2_USER_DATA_FOLDER: path.join(directory, 'webview'),
      ...env,
    },
  });
  if (stderr) app.stderr.on('data', (data) => stderr(data.toString()));
  const shutdown = async (browser, { force = false } = {}) => {
    if (app.pid && app.exitCode === null) {
      const flags = force ? ['/F', '/T'] : [];
      spawnSync('taskkill', [...flags, '/PID', String(app.pid)], {
        stdio: 'ignore',
        windowsHide: true,
      });
      for (let i = 0; i < 100 && app.exitCode === null; i++) await sleep(100);
      if (app.exitCode === null) app.kill();
    }
    await browser?.close().catch(() => {});
  };
  let endpoint;
  for (let i = 0; i < 120 && !endpoint; i++) {
    try {
      endpoint = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    } catch {
      await sleep(250);
    }
  }
  if (!endpoint) {
    await shutdown();
    throw new Error('The app did not open its debugging endpoint.');
  }
  return { app, port, endpoint, shutdown };
}

async function launchPage({ executable = testBinary(), ...options }) {
  // WKWebView has no CDP endpoint; the debug build's test channel stands in for it.
  if (process.platform === 'darwin') {
    const { directory, visible = false, env = {}, stderr } = options;
    const { launchMacPage } = await import('./mac-page.mjs');
    return launchMacPage({ executable, directory, visible, env, stderr });
  }
  const { app, endpoint, shutdown } = await startWindowsApp({ executable, ...options });
  const browser = await chromium.connectOverCDP(endpoint.webSocketDebuggerUrl);
  for (let i = 0; i < 80; i++) {
    const page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => candidate.url().includes('tauri.localhost'));
    if (page)
      return {
        app,
        browser,
        page,
        version: endpoint.Browser,
        stop: (options) => shutdown(browser, options),
      };
    await sleep(250);
  }
  await shutdown(browser);
  throw new Error('The app page did not appear.');
}
