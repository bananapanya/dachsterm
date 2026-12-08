// I18N.3 in the real app in English, against the real OpenSSH fixture: the command palette, the
// shortcut list, a name search and the archive view on the server, and the native confirmation
// before a server file goes to its default program. Every line still in Korean that is not the
// test's own data (session name, file names, typed text) is collected and fails the check.
// Run by test-native.mjs with `--language-only` after the English sign-in checks.
import { expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const hangul = /[ᄀ-ᇿ㄰-㆏가-힣]/;
const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Reads, then answers, the app's native message box through UI Automation. Asynchronous: a
 * blocking wait would also hold back the CDP request that makes the app show the box.
 */
function nativeDialog(pid, answer) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.join(here, 'lib', 'native-dialog.ps1'),
        '-ProcessId',
        String(pid),
        '-Button',
        answer,
      ],
      { windowsHide: true, timeout: 60000 },
    );
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve(out.trim());
      // App-authored text and the script's own message, never typed secrets.
      console.error(`native dialog: ${(err || out).slice(0, 400)}`);
      reject(new Error('native dialog not answered'));
    });
  });
}

export async function verifyEnglishScreens({
  page,
  pane,
  invoke,
  command,
  output,
  docker,
  probe,
  appPid,
  setStage,
  data,
}) {
  const leftovers = [];
  const scan = async (where, text) => {
    for (const line of text.split('\n'))
      if (hangul.test(line) && !data.some((d) => line.includes(d)))
        leftovers.push(`${where}: ${line.trim()}`);
  };
  const asProbe = (script) =>
    docker(['exec', '-u', 'probe', probe('CONTAINER'), 'sh', '-c', script]).trim();
  const palette = page.getByRole('dialog', { name: 'Search everything' });
  const run = async (action) => {
    await page.keyboard.press('ControlOrMeta+Shift+P');
    await palette.getByRole('combobox', { name: 'Search words' }).fill(action);
    // Some actions are listed twice (the file action and the server's own, for a name search);
    // Enter takes the first.
    await expect(
      palette.getByRole('option', { name: new RegExp(`^${action}`) }).first(),
    ).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(palette).toHaveCount(0);
  };

  setStage('I18N.3 command palette in English');
  await page.keyboard.press('ControlOrMeta+Shift+P');
  await expect(palette).toBeVisible();
  await scan('palette', await palette.innerText());
  // Each group's items, so more than the first screen is read.
  for (const query of ['tab', 'server', 'file', 'connection', 'terminal', 'settings']) {
    await palette.getByRole('combobox', { name: 'Search words' }).fill(query);
    await page.waitForTimeout(300);
    await scan(`palette "${query}"`, await palette.innerText());
  }
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  console.log('PASS I18N.3 palette read in English');

  setStage('I18N.3 shortcut list in English');
  await run('Keyboard shortcuts');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(shortcuts).toBeVisible();
  await scan('shortcut list', await shortcuts.innerText());
  await page.keyboard.press('Escape');
  await expect(shortcuts).toHaveCount(0);
  console.log('PASS I18N.3 shortcut list read in English');

  setStage('I18N.3 name search on the server in English');
  asProbe(
    "mkdir -p ~/i18n-check && printf 'x' > ~/i18n-check/i18n-target.txt && " +
      "python3 -c \"import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],'w'); z.writestr('docs/readme.txt','hello'); z.writestr('run.sh','echo hi'); z.close()\" ~/i18n-check/sample.zip && " +
      "printf 'echo hi\\n' > ~/i18n-check/run.sh",
  );
  await run('Find files by name');
  const search = page.getByRole('searchbox', { name: 'File name to find' });
  await expect(search).toBeEditable();
  // The new tab can reset its words once it settles; type until the value stays.
  await expect(async () => {
    await search.fill('i18n-target');
    await expect(search).toHaveValue('i18n-target', { timeout: 1000 });
  }).toPass();
  await search.press('Enter');
  const results = page.locator('.search-pane').filter({ has: search });
  await expect(results).toContainText('i18n-target.txt', { timeout: 30000 });
  await scan('file search', await results.innerText());
  console.log('PASS I18N.3 a server name search read in English');

  setStage('I18N.3 archive view on the server in English');
  await page.locator('.tab-strip').getByRole('tab').first().click();
  await command("cd ~/i18n-check && printf 'ARCH_%s\\n' READY");
  await output('ARCH_READY');
  const files = page.getByRole('complementary').filter({ has: page.getByLabel('Remote path') });
  await expect(page.getByLabel('Remote path', { exact: true })).toHaveAttribute(
    'data-path',
    '/home/probe/i18n-check',
    { timeout: 20000 },
  );
  await files.locator('.file-row').filter({ hasText: 'sample.zip' }).dblclick();
  const archive = page.locator('[data-file-tab="/home/probe/i18n-check/sample.zip"]');
  // Folders start closed: docs/readme.txt shows as the docs folder.
  await expect(archive).toContainText('docs', { timeout: 30000 });
  await expect(archive).toContainText('run.sh');
  await expect(archive).toContainText('ZIP archive');
  await scan('archive view', await archive.innerText());
  console.log('PASS I18N.3 archive view read in English');

  setStage('I18N.3 key install in English');
  // A new key in a throwaway folder, then its "Add to session" panel. Nothing is added to the
  // server: the panel is read and closed.
  const keys = mkdtempSync(path.join(tmpdir(), 'dachsterm-i18n-keys-'));
  try {
    await page.locator('.toolbar-menu summary', { hasText: 'Tools' }).click();
    await page
      .locator('.toolbar-menu-items')
      .getByRole('button', { name: 'Generate SSH key', exact: true })
      .click();
    const maker = page.getByRole('dialog', { name: 'SSH Key Generation', exact: true });
    await expect(maker.getByLabel('Save folder', { exact: true })).not.toHaveValue('');
    await scan('key generation', await maker.innerText());
    await maker.getByLabel('File name', { exact: true }).fill('i18n_key');
    await maker.getByLabel('Save folder', { exact: true }).fill(keys);
    await maker.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(maker.getByRole('textbox', { name: 'Public key', exact: true })).toBeVisible({
      timeout: 60000,
    });
    await scan('key generated', await maker.innerText());
    await maker.getByRole('button', { name: 'Add to session…', exact: true }).click();
    const install = page.getByRole('dialog', { name: 'Add SSH key to a session' });
    await expect(install).toBeVisible();
    await scan('key install', await install.innerText());
    await page.keyboard.press('Escape');
    await expect(install).toHaveCount(0);
    console.log('PASS I18N.3 key generation and key install read in English');
  } finally {
    rmSync(keys, { recursive: true, force: true });
  }

  // Nothing reads or answers a macOS alert here, and it would come up on the person's screen.
  if (process.platform === 'darwin') console.log('SKIP I18N.3 native confirmation (macOS)');
  else {
    setStage('I18N.3 native confirmation before a default program');
    await page.locator('.tab-strip').getByRole('tab').first().click();
    const opening = invoke('edit_open_default', {
      id: await pane().getAttribute('data-connection-id'),
      profileId: (await invoke('sessions')).profiles[0].id,
      path: '/home/probe/i18n-check/run.sh',
      uploadMode: 'ask',
    }).then(
      () => 'opened',
      (error) => String(error),
    );
    const shown = await nativeDialog(appPid, 'No');
    // The Yes/No labels are Windows' own, in the Windows display language; only the app's title and
    // message are read.
    await scan(
      'native confirmation',
      shown
        .split('\n')
        .filter((line) => !line.startsWith('BUTTONS:'))
        .join('\n'),
    );
    const answer = await opening;
    if (!/cancel/i.test(answer)) throw new Error(`refusing should cancel the opening: ${answer}`);
    await scan('native confirmation result', answer);
    console.log(`PASS I18N.3 native confirmation read in English: ${shown.replace(/\s+/g, ' ')}`);
  }

  setStage('I18N.3 no Korean left in the screens read');
  if (leftovers.length) {
    console.error(`KOREAN LEFT (${leftovers.length}):\n${leftovers.join('\n')}`);
    throw new Error(`${leftovers.length} lines are still in Korean in the English app`);
  }
  console.log('PASS I18N.3 no Korean UI text in the screens checked');
}
