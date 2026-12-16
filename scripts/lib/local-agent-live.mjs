// The tab states of real agents on this PC (AW.1, AW.2, AW.7), one short turn each, run by
// `test-local-agent-native.mjs --live` (`npm run test:local-agent:live`). Not part of a gate: it
// spends three small turns of the user's accounts.
//
// 1. AW.1: Claude Code started from the tab menu, which gives it the status hooks with
//    `--settings`. Its session report reaches the tab, and a turn shows working, then done.
// 2. AW.2: `claude` typed by hand, with no hooks: the tab is tied to its session ID through its
//    session file. Its state is the one it reports itself through OSC 7501, which outranks the
//    guess; the guess alone is checked with a stand-in by the default run.
// 3. AW.7: `codex` typed by hand: the guessed state follows its rollout, and the monitor takes the
//    account's limits from it. `DACHSTERM_CODEX_MODEL` picks a model the account can use.
//
// Every agent runs in %TEMP%\dachsterm-am-live, the folder Claude Code was told to trust once (see
// test-agent-monitor-live.mjs), with the real settings folders, which are only read. Codex is
// given its sandbox and approval policy on the command line, so it asks nothing first.
import { expect } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './native-app.mjs';
import { chooseTabMenu } from '../native-workspace.mjs';

const work = path.join(tmpdir(), 'dachsterm-am-live');
const codexModel = process.env.DACHSTERM_CODEX_MODEL ?? 'gpt-6-luna';
/** `DACHSTERM_LIVE_STEPS=plain,codex` runs only those, so a passed step spends no turn again. */
const steps = new Set((process.env.DACHSTERM_LIVE_STEPS ?? 'hooked,plain,codex').split(','));
const REPLY = "'Reply with the single word OK.'";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const uuid = /^DachsTerm;agent;session;claude;[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

let pinned = 0;

/** The pane `open` adds, pinned by a mark of its own, and its tab. */
async function newPane(page, open) {
  await page.evaluate(() =>
    document.querySelectorAll('section').forEach((pane) => (pane.dataset.old = 'yes')),
  );
  await open();
  const fresh = page.locator('section:not([data-old])', { has: page.locator('.xterm') });
  await expect(fresh).toHaveCount(1, { timeout: 20000 });
  const mark = `l${++pinned}`;
  await fresh.evaluate((pane, mark) => (pane.dataset.pinned = mark), mark);
  // The tab just opened is the selected one of the focused group.
  const key = await page
    .locator('.tab-strip[data-focused-group="true"] .session-tab.selected')
    .getAttribute('data-tab-key');
  return {
    pane: page.locator(`[data-pinned="${mark}"]`),
    badge: page.locator(`[data-tab-key="${key}"] .program-status`),
  };
}

/** Pastes a short line and presses Enter: a long one can lose its Enter in the console host. */
async function line(pane, text) {
  const input = pane.locator('.xterm-helper-textarea');
  await input.focus();
  await input.evaluate((element, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
  await sleep(500);
  await input.press('Enter');
}

/** Each OSC 777 and 7501 report the page receives from any terminal, in order. */
async function watchReports(page) {
  await page.evaluate(() => {
    const callbacks = window.__TAURI_INTERNALS__.callbacks;
    const set = callbacks.set.bind(callbacks);
    const decoder = new TextDecoder('latin1');
    window.__reports = [];
    callbacks.set = (id, callback) =>
      set(id, (raw) => {
        const message = raw?.message;
        // Long output comes as raw bytes after the frame's eight-byte number.
        const bytes =
          message instanceof ArrayBuffer
            ? new Uint8Array(message, 8)
            : message?.type === 'data'
              ? message.bytes
              : null;
        if (bytes)
          for (const match of decoder
            .decode(Uint8Array.from(bytes))
            // eslint-disable-next-line no-control-regex -- the sequence's own control characters.
            .matchAll(/\x1b\](?:777;(DachsTerm;[^\x07\x1b]*)|7501;([^\x07\x1b]*))/g))
            window.__reports.push(match[1] ?? `7501;${match[2]}`);
        return callback(raw);
      });
  });
}

/** The states the tab's badge showed, read every half second until `last` shows or time runs out. */
async function badgeStates(badge, last, ms) {
  const seen = [];
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const text = (await badge.count()) ? await badge.first().textContent() : '';
    if (text && seen.at(-1) !== text) seen.push(text);
    if (text === last) break;
  }
  return seen;
}

/** Ends the agent in `pane` as a user would. */
async function quit(page, pane) {
  await pane.locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Control+C');
  await sleep(300);
  await page.keyboard.press('Control+C');
}

/** Claude Code sessions running in the work folder: only those this check started. */
const ownSessions = (invoke) =>
  invoke('agent_monitor_poll', { ssh: [], wsl: false }).then((snapshot) =>
    snapshot.sessions.filter((s) => s.cwd?.endsWith(path.basename(work)) && s.pid),
  );

export async function checkLiveAgents() {
  // Run from inside a Claude Code session, the app would hand its markers to the agents it starts.
  for (const key of Object.keys(process.env))
    if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_CODE_')) delete process.env[key];
  mkdirSync(work, { recursive: true });
  const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-local-agent-live-'));
  let opened;
  let invoke;
  try {
    opened = await launchNativeApp({ directory });
    const { page } = opened;
    await liveSteps(
      page,
      (invoke = (command, args) =>
        page.evaluate(
          ([name, args]) => window.__TAURI_INTERNALS__.invoke(name, args),
          [command, args],
        )),
    );
  } finally {
    // An agent the app did not end with its tab is ended here, never one the user runs elsewhere.
    for (const s of await ownSessions(invoke).catch(() => []))
      try {
        process.kill(s.pid);
      } catch {
        // Already ended.
      }
    await opened?.stop();
    rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

async function liveSteps(page, invoke) {
  await watchReports(page);
  const reports = [];
  const take = async () => reports.push(...(await page.evaluate(() => window.__reports.splice(0))));
  const openShell = () =>
    newPane(page, () =>
      page.locator('.local-targets').getByTitle('Windows PowerShell 새 터미널 열기').click(),
    );

  if (steps.has('hooked')) {
    const { pane: shell } = await openShell();
    await expect(shell.locator('.xterm-accessibility-tree')).toHaveText(/\S/, { timeout: 20000 });
    await sleep(1500);
    const { pane: hooked, badge: hookedBadge } = await newPane(page, async () => {
      await chooseTabMenu(page, '같은 경로에서 Claude Code', shell);
      const dialog = page.getByRole('dialog', { name: 'Claude Code 시작', exact: true });
      await dialog.getByRole('textbox', { name: '폴더' }).fill(work);
      await dialog.getByLabel('시작 방식').selectOption('new');
      await expect(dialog).toContainText('--settings');
      await dialog.getByRole('button', { name: '시작', exact: true }).click();
    });
    await expect
      .poll(
        async () => {
          await take();
          return reports.some((r) => uuid.test(r));
        },
        { timeout: 45000 },
      )
      .toBe(true);
    console.log('PASS the tab menu start of claude reports its session to the tab');
    // Its first screen takes a moment after the session starts; typing before it is lost.
    await sleep(3000);
    await line(hooked, 'Reply with the single word OK.');
    const hookedSeen = await badgeStates(hookedBadge, '완료', 120000);
    await take();
    expect(hookedSeen).toContain('완료');
    expect(reports).toEqual(expect.arrayContaining(['DachsTerm;status;working']));
    expect(reports).toEqual(expect.arrayContaining(['DachsTerm;status;done']));
    console.log(`PASS the hooked turn reports working then done; the tab showed ${hookedSeen}`);
    await quit(page, hooked);
  }

  // 2. AW.2: typed by hand, no hooks.
  if (steps.has('plain')) {
    const { pane: plain, badge: plainBadge } = await openShell();
    await expect(plain.locator('.xterm-accessibility-tree')).toHaveText(/\S/, { timeout: 20000 });
    await sleep(1500);
    await line(plain, `cd '${work}'`);
    await sleep(800);
    await line(plain, `claude --model haiku ${REPLY}`);
    await take();
    reports.length = 0;
    const plainSeen = await badgeStates(plainBadge, '완료', 120000);
    await take();
    // No hook is set up for this claude, but Claude Code speaks the app's OSC 7501 itself: it asks,
    // then reports, and its own report outranks the guess from its session file.
    expect(reports.filter((r) => r.startsWith('DachsTerm;status;'))).toEqual([]);
    expect(reports).toEqual(
      expect.arrayContaining([
        '7501;?',
        '7501;state=working:app=claude-code',
        '7501;state=done:app=claude-code',
      ]),
    );
    expect(plainSeen).toContain('완료');
    const tied = (await invoke('local_tab_agents')).filter((a) => a.program === 'claude');
    expect(tied.some((a) => a.sessionId && a.status === 'idle')).toBe(true);
    console.log(
      `PASS a hand-typed claude reports through OSC 7501 and is tied by its session file; the tab showed ${plainSeen}`,
    );
    await quit(page, plain);
  }

  // 3. AW.7: codex typed by hand.
  if (steps.has('codex')) {
    const { pane: codexShell, badge: codexBadge } = await openShell();
    await expect(codexShell.locator('.xterm-accessibility-tree')).toHaveText(/\S/, {
      timeout: 20000,
    });
    await sleep(1500);
    await line(codexShell, `cd '${work}'`);
    await sleep(800);
    await line(
      codexShell,
      `codex -m ${codexModel} -c model_reasoning_effort=low -s read-only -a never ${REPLY}`,
    );
    const codexSeen = await badgeStates(codexBadge, '완료', 180000);
    if (!codexSeen.includes('완료'))
      console.error(
        (await codexShell.locator('.xterm-accessibility-tree').textContent())
          .replace(/\s+/g, ' ')
          .slice(-800),
      );
    expect(codexSeen).toContain('완료');
    const codexTied = (await invoke('local_tab_agents')).filter((a) => a.program === 'codex');
    expect(codexTied.length).toBe(1);
    console.log(
      `PASS a hand-typed codex is followed through its rollout; the tab showed ${codexSeen}`,
    );
    const usage = await invoke('agent_monitor_poll', { ssh: [], wsl: false }).then(
      (snapshot) => snapshot.codexUsage,
    );
    expect(usage.primary?.usedPercentage).toEqual(expect.any(Number));
    const windows = [usage.primary, usage.secondary]
      .filter(Boolean)
      .map((w) => `${w.windowMinutes} min`);
    console.log(`PASS the monitor takes Codex's limits from the turn (${windows.join(', ')})`);
    await quit(page, codexShell);
  }
}
