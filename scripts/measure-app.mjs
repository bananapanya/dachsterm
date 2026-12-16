// What the real app costs: start, idle and terminal output, in time, CPU and memory. Windows only
// (WebView2 over CDP). Memory and CPU come from the app's own `app_resources`. It talks to CDP
// directly and turns no network recording on, since that keeps IPC responses in the renderer.
// A debug build's numbers say little about speed. An optimized build with the test hooks:
//   CARGO_TARGET_DIR=target/perf CARGO_PROFILE_RELEASE_DEBUG_ASSERTIONS=true npm run tauri -- build --no-bundle
// Usage: node scripts/measure-app.mjs [--app <exe>] [--runs 3] [--mib 24] [--idle 30] [--out <json>]
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startWindowsApp, testBinary } from './lib/native-app.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const executable = arg('app', testBinary());
const runs = Number(arg('runs', 3));
const mib = Number(arg('mib', 24));
const idleSeconds = Number(arg('idle', 30));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** One page's CDP session over a plain WebSocket. */
async function connect(port) {
  let target;
  for (let i = 0; i < 400 && !target; i++) {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = pages.find((page) => page.url.includes('tauri.localhost'));
    if (!target) await sleep(25);
  }
  if (!target) throw new Error('The app page did not appear.');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const waiting = new Map();
  let next = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const answer = waiting.get(id);
    waiting.delete(id);
    if (error) answer?.reject(new Error(error.message));
    else answer?.resolve(result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++next, { resolve, reject });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  const evaluate = async (fn, ...args) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return { send, evaluate, close: () => socket.close() };
}

async function until(page, what, fn, ...args) {
  for (let i = 0; i < 4000; i++) {
    if (await page.evaluate(fn, ...args)) return;
    await sleep(50);
  }
  const screen = await page.evaluate(() =>
    [...document.querySelectorAll('.xterm-accessibility-tree > *')].map((r) =>
      r.textContent.trim(),
    ),
  );
  throw new Error(`Timed out: ${what}\n${screen.filter(Boolean).slice(-5).join('\n')}`);
}

/** The app's memory and its CPU since the last reading, in percent of one core. */
const resources = async (page) => {
  const [report, cores] = await page.evaluate(async () => [
    await window.__TAURI_INTERNALS__.invoke('app_resources'),
    navigator.hardwareConcurrency,
  ]);
  const part = ({ cpu, memory }) => ({ cpu: (cpu ?? 0) * cores, mib: memory / 1048576 });
  return { app: part(report.parts.app), webview: part(report.parts.webview) };
};
/** The page's live JavaScript heap once garbage is gone. */
const heap = async (page) => {
  await page.send('HeapProfiler.collectGarbage');
  await page.send('HeapProfiler.collectGarbage');
  return (await page.send('Runtime.getHeapUsage')).usedSize / 1048576;
};

/** The main thread's work for one load of the page, which the first one does before CDP is there. */
async function reload(page) {
  await page.send('Performance.enable');
  const read = async () => {
    const { metrics } = await page.send('Performance.getMetrics');
    const value = (name) => metrics.find((m) => m.name === name).value * 1000;
    return { scriptMs: value('ScriptDuration'), taskMs: value('TaskDuration') };
  };
  await page.evaluate(() => (window.before = true));
  const from = await read();
  await page.send('Page.reload');
  await until(
    page,
    'the first screen again',
    () => !window.before && !!document.querySelector('.local-targets button'),
  );
  await sleep(1500);
  const to = await read();
  // The counters may start over with the new page.
  const spent = (key) => (to[key] >= from[key] ? to[key] - from[key] : to[key]);
  return { scriptMs: spent('scriptMs'), taskMs: spent('taskMs') };
}

// Command Prompt: its prompt is the same whatever the user's PowerShell profile draws.
async function openShell(page, count) {
  await page.evaluate(() => {
    document.querySelector('.local-targets [title^="명령 프롬프트"]').click();
  });
  await until(
    page,
    'the shell prompt',
    (n) => {
      const screens = [...document.querySelectorAll('.xterm-accessibility-tree')];
      return screens.length >= n && screens.every((s) => s.textContent.includes('>'));
    },
    count,
  );
}

async function type(page, line) {
  await page.evaluate((text) => {
    const areas = [...document.querySelectorAll('.xterm-helper-textarea')];
    const area = areas.find((candidate) => candidate.closest('.xterm').offsetParent);
    area.focus();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    area.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, line);
  await sleep(300);
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...key });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
}

/** IPC requests by command, from the resource timeline. */
const requests = (page) =>
  page.evaluate(() => {
    const counts = {};
    for (const { name } of performance.getEntriesByType('resource')) {
      if (!name.startsWith('http://ipc.localhost/')) continue;
      const command = decodeURIComponent(name.slice('http://ipc.localhost/'.length));
      counts[command] = (counts[command] ?? 0) + 1;
    }
    return counts;
  });

async function run(index, file) {
  const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-measure-'));
  const started = performance.now();
  const opened = await startWindowsApp({ executable, directory });
  let page;
  try {
    page = await connect(opened.port);
    await until(page, 'the first screen', () => !!document.querySelector('.local-targets button'));
    const start = { shownMs: performance.now() - started, ...(await reload(page)) };
    await sleep(8000);
    start.heapMib = await heap(page);

    // Idle: nothing is open and nobody touches the app.
    await page.evaluate(() => {
      performance.clearResourceTimings();
      performance.setResourceTimingBufferSize(100000);
    });
    await resources(page);
    await sleep(idleSeconds * 1000);
    const idle = { ...(await resources(page)), requests: await requests(page) };

    await openShell(page, 1);
    await page.evaluate(() => performance.clearResourceTimings());
    await resources(page);
    const tag = `done-${index}`;
    const from = performance.now();
    await type(page, `type "${file}" & echo ${tag}`);
    await until(
      page,
      'the output',
      (mark) =>
        [...document.querySelectorAll('.xterm-accessibility-tree')].some((s) =>
          [...s.children].some((row) => row.textContent.trim() === mark),
        ),
      tag,
    );
    const ms = performance.now() - from;
    const output = {
      seconds: ms / 1000,
      mibPerSecond: mib / (ms / 1000),
      ...(await resources(page)),
    };
    output.requests = await requests(page);
    await sleep(5000);
    const after = { ...(await resources(page)), heapMib: await heap(page) };
    await sleep(3000);
    after.settled = await resources(page);
    return { start, idle, output, after };
  } finally {
    page?.close();
    await opened.shutdown(null, { force: true });
    await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

const folder = await mkdtemp(path.join(tmpdir(), 'dachsterm-output-'));
try {
  const file = path.join(folder, 'output.txt');
  // Plain, coloured and Korean lines, as a build or a server log prints them.
  const lines =
    'drwxr-xr-x  2 probe probe  4096 Nov 16 12:00 \x1b[1;34mdirectory-name-0123456789\x1b[0m\r\n' +
    '2026-11-16T12:00:00.000Z INFO worker[42] request served in 12ms path=/api/v1/items?page=7\r\n';
  await writeFile(file, lines.repeat(Math.ceil((mib * 1048576) / lines.length)));
  const results = [];
  for (let i = 0; i < runs; i++) {
    const result = await run(i, file);
    results.push(result);
    console.log(JSON.stringify(result));
  }
  const mid = (pick) => median(results.map(pick)).toFixed(1);
  console.log(`
${executable}, median of ${runs}
start    shown ${mid((r) => r.start.shownMs)}ms, one page load: script ${mid((r) => r.start.scriptMs)}ms, main thread ${mid((r) => r.start.taskMs)}ms, heap ${mid((r) => r.start.heapMib)}MiB
idle     app ${mid((r) => r.idle.app.cpu)}% + webview ${mid((r) => r.idle.webview.cpu)}% of a core, app ${mid((r) => r.idle.app.mib)}MiB, webview ${mid((r) => r.idle.webview.mib)}MiB
output   ${mid((r) => r.output.mibPerSecond)}MiB/s (${mid((r) => r.output.seconds)}s), app ${mid((r) => r.output.app.cpu)}% + webview ${mid((r) => r.output.webview.cpu)}% of a core, webview ${mid((r) => r.output.webview.mib)}MiB
after    app ${mid((r) => r.after.settled.app.mib)}MiB, webview ${mid((r) => r.after.settled.webview.mib)}MiB, heap ${mid((r) => r.after.heapMib)}MiB`);
  const out = arg('out', null);
  if (out) await writeFile(out, JSON.stringify({ executable, mib, results }, null, 2));
} finally {
  await rm(folder, { recursive: true, force: true });
}
