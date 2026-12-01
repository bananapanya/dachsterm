// The macOS test channel itself (M.9), against the built debug app: the window stays out of the
// way (no focus taken, throttling turned off), code runs in the page, key and mouse events from
// the channel arrive as trusted input in a text field and in xterm, and a local shell's output
// keeps flowing for the whole run while nobody can see the window.
//
//   node scripts/test-mac-channel-native.mjs [--visible] [--seconds 150] [--shot <file.png>]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchMacApp } from './lib/mac-channel.mjs';

if (process.platform !== 'darwin') {
  console.log('SKIP the test channel is macOS-only; Windows checks use the WebView2 port.');
  process.exit(0);
}
const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const visible = process.argv.includes('--visible');
const seconds = Number(option('--seconds', '150'));
const shot = option('--shot', null);
const executable =
  process.env.DACHSTERM_EXE ??
  path.resolve(process.env.CARGO_TARGET_DIR ?? 'target', 'debug', 'dachsterm');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The process id of the app in front. Only this app taking the front is a failure: the person may switch apps. */
function frontPid() {
  const asn = execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim();
  const info = execFileSync('lsappinfo', ['info', '-only', 'pid', asn], { encoding: 'utf8' });
  return Number(/"pid"=(\d+)/.exec(info)?.[1]);
}

async function waitFor(channel, fn, arg, what, timeout = 15000) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await channel.evaluate(fn, arg);
    if (value) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

const center = (channel, selector) =>
  channel.evaluate((selector) => {
    const element = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length);
    if (!element) return null;
    const r = element.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, selector);

const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-channel-'));
const { app, channel, stop } = await launchMacApp({ executable, directory, visible });
const notInFront = (when) =>
  assert.notEqual(frontPid(), app.pid, `the app is not in front ${when}`);
try {
  const status = await channel.status();
  console.log(`status ${JSON.stringify(status)}`);
  for (const name of [
    'app-nap',
    'occlusion',
    'hidden-timers',
    'hidden-timers-increase',
    'process-suppression',
  ])
    assert.ok(status.applied.includes(name), `${name} is turned off`);
  await sleep(2000);
  notInFront('after start');
  console.log('PASS the app started without taking focus');

  const times = [];
  for (let i = 0; i < 50; i++) {
    const start = performance.now();
    await channel.evaluate(() => 1);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(
    `PASS evaluate round trip median ${times[25].toFixed(1)} ms, p95 ${times[47].toFixed(1)} ms`,
  );

  await channel.evaluate(() => {
    window.__channelEvents = [];
    for (const type of ['keydown', 'mousedown', 'click'])
      window.addEventListener(
        type,
        (e) =>
          window.__channelEvents.push({ type, key: e.key, code: e.code, trusted: e.isTrusted }),
        true,
      );
  });
  const field = await center(
    channel,
    'input[type="search"], input[type="text"], input:not([type])',
  );
  assert.ok(field, 'the start screen has a text field');
  await channel.click(field.x, field.y);
  await channel.type('ab1');
  const typed = await channel.evaluate(() => ({
    value: document.activeElement?.value,
    events: window.__channelEvents,
  }));
  console.log(`field ${JSON.stringify(typed)}`);
  assert.equal(typed.value, 'ab1', 'typed keys land in the focused field');
  assert.ok(
    typed.events.length > 0 && typed.events.every((e) => e.trusted),
    'every event is trusted',
  );
  assert.ok(
    typed.events.some((e) => e.type === 'click'),
    'the mouse click arrives',
  );
  console.log('PASS mouse and keys arrive as trusted input in a text field');
  await channel.press('Escape');

  await channel.press('Meta+Shift+L');
  const shell = await waitFor(
    channel,
    () => {
      const dialog = document.querySelector('dialog[open], [role="dialog"]');
      const button =
        dialog &&
        [...dialog.querySelectorAll('button')].find((b) =>
          /로컬 셸/.test(b.getAttribute('aria-label') ?? b.textContent),
        );
      if (!button) return null;
      const r = button.getBoundingClientRect();
      return {
        x: r.x + r.width / 2,
        y: r.y + r.height / 2,
        name: button.getAttribute('aria-label') ?? button.textContent,
      };
    },
    undefined,
    'the local terminal dialog',
  );
  console.log(`PASS Cmd+Shift+L opened the local terminal dialog; clicking "${shell.name}"`);
  await channel.click(shell.x, shell.y);
  const tree = '.xterm-accessibility-tree';
  await waitFor(
    channel,
    (s) => (document.querySelector(s)?.textContent ?? '').trim().length > 0,
    tree,
    'a shell prompt',
  );
  const screen = await center(channel, '.xterm-screen');
  await channel.click(screen.x, screen.y);
  await channel.type('echo CHANNEL_$((40+2))');
  await channel.press('Enter');
  await waitFor(
    channel,
    (s) => document.querySelector(s)?.textContent.includes('CHANNEL_42'),
    tree,
    'the echo',
  );
  console.log('PASS keys typed into xterm reach the shell');

  const loop = path.join(directory, 'flood.sh');
  const log = path.join(directory, 'times');
  writeFileSync(
    loop,
    [
      'now() { perl -MTime::HiRes=time -e "printf q(%.3f), time"; }',
      `end=$(( $(date +%s) + ${seconds} ))`,
      `while [ "$(date +%s)" -lt "$end" ]; do`,
      '  s=$(now); head -c 16000000 /dev/zero | tr "\\0" x | fold -w 160; e=$(now)',
      `  echo "$s $e" >> '${log}'`,
      'done',
      'clear; echo FLOOD_DONE',
      '',
    ].join('\n'),
  );
  await channel.type(`sh '${loop}'`);
  await channel.press('Enter');
  const started = Date.now();
  const samples = [];
  while (Date.now() - started < (seconds + 30) * 1000) {
    await sleep(10000);
    const probe = await channel.evaluate(
      async () => {
        let ticks = 0;
        const timer = setInterval(() => ticks++, 50);
        let frames = 0;
        const until = performance.now() + 1000;
        await new Promise((resolve) => {
          const frame = () =>
            performance.now() < until ? (frames++, requestAnimationFrame(frame)) : resolve();
          requestAnimationFrame(frame);
        });
        clearInterval(timer);
        return { ticks, frames, visibility: document.visibilityState };
      },
      undefined,
      10000,
    );
    samples.push({ at: Math.round((Date.now() - started) / 1000), ...probe });
    notInFront(`at ${samples.at(-1).at}s`);
    if (
      await channel.evaluate(
        (s) => document.querySelector(s)?.textContent.includes('FLOOD_DONE'),
        tree,
      )
    )
      break;
  }
  const blocks = existsSync(log)
    ? readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split(' ').map(Number))
    : [];
  assert.ok(blocks.length > 0, 'the flood wrote its timings');
  const first = blocks[0][0];
  const buckets = new Map();
  for (const [s, e] of blocks) {
    const bucket = Math.floor((s - first) / 30) * 30;
    const entry = buckets.get(bucket) ?? { bytes: 0, time: 0 };
    entry.bytes += 16e6;
    entry.time += e - s;
    buckets.set(bucket, entry);
  }
  for (const [bucket, { bytes, time }] of buckets)
    console.log(
      `flood ${String(bucket).padStart(3)}-${bucket + 30}s ${(bytes / time / 1e6).toFixed(1)} MB/s`,
    );
  for (const sample of samples)
    console.log(
      `page at ${sample.at}s: timer ticks ${sample.ticks}/20 per s, frames ${sample.frames}/s, ${sample.visibility}`,
    );
  const total = blocks.reduce((sum, [s, e]) => sum + (e - s), 0);
  console.log(
    `PASS ${blocks.length} blocks of 16 MB, ${((blocks.length * 16e6) / total / 1e6).toFixed(1)} MB/s overall`,
  );

  if (shot) {
    writeFileSync(shot, await channel.screenshot());
    console.log(`PASS snapshot written to ${shot}`);
  }
  notInFront('at the end');
  console.log('PASS the app was never in front');
} finally {
  await stop();
  rmSync(directory, { recursive: true, force: true });
}
