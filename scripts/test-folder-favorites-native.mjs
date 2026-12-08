// Folder favorites in the real app: a tab menu agent start kept as a favorite, the
// connection tree row that starts it again in its folder, editing, a restart and removal.
// Claude Code is checked by the line typed at Command Prompt's first prompt, `<folder>><command>`,
// which shows both the folder the shell started in and the arguments; Codex by its process.
// A stand-in agent cannot be put first, because a shell of this PC takes PATH from the registry
// rather than from the app. So the installed claude and codex start in a scratch folder, and their
// tab is closed at once, before anything is answered: Claude Code waits on its folder trust
// question, Codex on its own first screen.
// On a Mac zsh reads a made-up folder, which draws Command Prompt's prompt and puts stand-ins that
// only wait before the installed agents, so the user's own Claude Code and Codex are never started.
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanShell, mac, shellRow } from './lib/local-shell.mjs';
import { launchNativeApp } from './lib/native-app.mjs';
import { chooseTabMenu, showSidebarView } from './native-workspace.mjs';

const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'dachsterm-favorites-')));
// A folder name with a space and Hangul: a shell of this PC starts in it without quoting.
const workName = 'fav 작업';
const work = path.join(directory, workName);
await mkdir(work);
// Claude Code gets the app's status hooks file (AW.1); the scratch path needs no quoting in cmd.
const hooks = `--settings ${path.join(directory, 'agent-hooks', 'claude-status-hooks.json')}`;

const bin = path.join(directory, 'bin');
const env = cleanShell(directory, bin);
if (mac) {
  await mkdir(bin);
  for (const agent of ['claude', 'codex'])
    await writeFile(path.join(bin, agent), '#!/bin/sh\nwhile :; do sleep 1; done\n', {
      mode: 0o755,
    });
  await writeFile(path.join(env.ZDOTDIR, '.zshrc'), "PROMPT='%/>'\n");
}

let opened;
async function launch() {
  opened = await launchNativeApp({ directory, env });
  await expect(opened.page.getByRole('heading', { name: '서버 작업의 편안한 시작' })).toBeVisible();
  return opened.page;
}

const shells = (page) =>
  page.getByRole('region', {
    name: mac ? /기본 셸 터미널$/ : '명령 프롬프트 터미널',
    exact: true,
  });
const favorites = (page) =>
  page.locator('.conn-tree').getByRole('list', { name: '즐겨찾기', exact: true });
/** A favorite's row button; its ✕ is a separate button whose name also starts with the name. */
const favoriteRow = (page, name) =>
  favorites(page).locator('.tree-shortcut-target', { hasText: name });

/** The command lines of every process the app started, their children included. */
function appCommandLines() {
  if (mac) {
    const rows = spawnSync('/bin/ps', ['-axwwo', 'pid=,ppid=,command='], {
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    })
      .stdout.split('\n')
      .flatMap((row) => {
        const [, pid, parent, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row) ?? [];
        return pid ? [{ pid: Number(pid), parent: Number(parent), command }] : [];
      });
    const tree = [opened.app.pid];
    for (let i = 0; i < tree.length; i++)
      tree.push(...rows.filter((p) => p.parent === tree[i]).map((p) => p.pid));
    return rows.filter((p) => tree.includes(p.pid)).map((p) => p.command);
  }
  const { stdout } = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress',
    ],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 },
  );
  const all = JSON.parse(stdout);
  const mine = new Set([opened.app.pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all)
      if (!mine.has(p.ProcessId) && mine.has(p.ParentProcessId)) grew = !!mine.add(p.ProcessId);
  }
  return all.filter((p) => mine.has(p.ProcessId)).map((p) => p.CommandLine ?? '');
}

/**
 * Runs `start`, which opens one new shell tab, checks what it started, then closes that tab.
 *
 * By default the check is the line typed at the prompt in the work folder: rows are joined without
 * breaks, so a line the pane wrapped still reads whole, and a page observer catches it as it is
 * drawn. Codex takes the whole screen at once and that frame may never be drawn, so `args` checks
 * instead that a codex process under the app runs with those arguments; the folder it starts in
 * comes from the same opening as Claude Code's.
 */
async function closeNewTab(page, start, { typed: line, args }) {
  const typed = line && `${work}>${line}`;
  await page.evaluate((typed) => {
    document.querySelectorAll('section').forEach((pane) => {
      pane.dataset.before = 'yes';
      delete pane.dataset.typed;
    });
    window.__typedWatch?.disconnect();
    if (!typed) return;
    window.__typedWatch = new MutationObserver(() =>
      document.querySelectorAll('.xterm-accessibility-tree').forEach((tree) => {
        const pane = tree.closest('section');
        // A wrapped row may end in padding, so spaces are left out of both sides.
        const flat = (text) => text.replace(/\s+/g, '');
        if (pane && flat(tree.textContent ?? '').includes(flat(typed))) pane.dataset.typed = 'yes';
      }),
    );
    window.__typedWatch.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, typed);
  await start();
  const pane = page.locator('section:not([data-before])').filter({ has: page.locator('.xterm') });
  await expect(pane).toHaveCount(1, { timeout: 20000 });
  try {
    if (typed) await expect(pane).toHaveAttribute('data-typed', 'yes', { timeout: 20000 });
    else
      await expect
        .poll(() => appCommandLines().some((c) => /codex/i.test(c) && c.includes(args)), {
          timeout: 20000,
        })
        .toBe(true);
  } catch (error) {
    const screens = await page.locator('.xterm-accessibility-tree').allTextContents();
    console.error(`Not started: ${typed ?? args}. The terminals show:\n${screens.join('\n')}`);
    throw error;
  }
  const tabs = page.locator('.session-tab');
  const count = await tabs.count();
  await chooseTabMenu(page, '탭 닫기', pane);
  await expect(tabs).toHaveCount(count - 1);
}

/** Starts an agent from the first shell's tab menu, typing the folder and keeping a favorite. */
async function keepFromTab(page, agent, name, mode = 'default') {
  await chooseTabMenu(page, `같은 경로에서 ${agent}`, shells(page).first());
  const dialog = page.getByRole('dialog', { name: `${agent} 시작`, exact: true });
  await dialog.getByRole('textbox', { name: '폴더' }).fill(work);
  await dialog.getByLabel('모드').selectOption(mode);
  await dialog.getByLabel('시작 방식').selectOption('new');
  // A mode that skips the agent's permission checks is warned about, and kept all the same.
  await expect(dialog.getByRole('alert')).toHaveCount(mode === 'default' ? 0 : 1);
  await dialog.getByRole('checkbox', { name: /즐겨찾기에 추가/ }).check();
  const field = dialog.getByRole('textbox', { name: '즐겨찾기 이름' });
  await expect(field).toHaveAttribute('placeholder', workName);
  await field.fill(name);
  await dialog.getByRole('button', { name: '시작', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

try {
  let page = await launch();
  await shellRow(page, '명령 프롬프트').click();
  await expect(shells(page).first().locator('.xterm-accessibility-tree')).toContainText(/\S/, {
    timeout: 15000,
  });

  await closeNewTab(page, () => keepFromTab(page, 'Claude Code', '작업 클로드'), {
    typed: `claude ${hooks}`,
  });
  await showSidebarView(page, '연결');
  const claudeRow = favoriteRow(page, '작업 클로드');
  await expect(claudeRow).toContainText(mac ? /기본 셸/ : '명령 프롬프트');
  await expect(claudeRow).toContainText('Claude Code');
  console.log('PASS a tab menu start is kept as a favorite and starts in the typed folder');

  await closeNewTab(page, () => claudeRow.click(), { typed: `claude ${hooks}` });
  console.log('PASS one click on the favorite opens a new shell in its folder and starts claude');

  const tabs = page.locator('.session-tab');
  const tabCount = await tabs.count();
  await claudeRow.click({ button: 'right' });
  await page
    .getByRole('menu', { name: '작업 클로드 즐겨찾기 작업' })
    .getByRole('menuitem', { name: /^수정/ })
    .click();
  const edit = page.getByRole('dialog', { name: 'Claude Code 즐겨찾기 수정', exact: true });
  await expect(edit.getByRole('textbox', { name: '폴더' })).toHaveValue(work);
  await edit.getByLabel('모드').selectOption('skip');
  await edit.getByLabel('시작 방식').selectOption('continue');
  await edit.getByRole('button', { name: '저장', exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(tabs).toHaveCount(tabCount);
  await closeNewTab(page, () => claudeRow.click(), {
    typed: `claude ${hooks} --continue --dangerously-skip-permissions`,
  });
  console.log(
    'PASS editing a favorite starts nothing, and the next click uses the new mode and start way',
  );

  await closeNewTab(page, () => keepFromTab(page, 'Codex', '작업 코덱스', 'bypass'), {
    args: '--dangerously-bypass-approvals-and-sandbox',
  });
  await expect(favorites(page).getByRole('listitem')).toHaveCount(2);
  console.log('PASS Codex with approvals and sandbox off is kept the same way, beside Claude Code');

  await opened.stop();
  page = await launch();
  await showSidebarView(page, '연결');
  await expect(favorites(page).getByRole('listitem')).toHaveCount(2);
  await shellRow(page, '명령 프롬프트').click();
  await closeNewTab(page, () => favoriteRow(page, '작업 코덱스').click(), {
    args: '--dangerously-bypass-approvals-and-sandbox',
  });
  console.log('PASS favorites survive a restart and still start their agent');

  await favorites(page)
    .getByRole('button', { name: /^작업 코덱스 .*즐겨찾기에서 제거$/ })
    .click();
  await expect(favorites(page).getByRole('listitem')).toHaveCount(1);
  console.log('PASS the ✕ removes only that favorite');
} finally {
  await opened?.stop();
  await rm(directory, { recursive: true, force: true }).catch(() => {});
}
