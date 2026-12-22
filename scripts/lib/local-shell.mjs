// This computer's own shell, in the app's terms, for native scripts that run on both systems.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const windows = process.platform === 'win32';
export const mac = process.platform === 'darwin';

/** The shell's name in the app: one every Windows has, or the Mac's login shell (zsh by default). */
export const shellName = (windowsName = 'Windows PowerShell') =>
  windows ? windowsName : /기본 셸$/;

/** The shell's row in the connection tree. `로컬 클러스터` sits among them and is not a shell. */
export const shellRow = (page, windowsName = 'Windows PowerShell') =>
  page
    .locator('.local-targets')
    .getByTitle(windows ? `${windowsName} 새 터미널 열기` : /기본 셸 새 터미널 열기$/);

/** The open tab of that shell, and the button that closes it. */
export const shellPane = (page, windowsName = 'Windows PowerShell') =>
  windows
    ? page.getByRole('region', { name: `${windowsName} 터미널`, exact: true })
    : page.getByRole('region', { name: /기본 셸 터미널$/ });
export const shellClose = (page, windowsName = 'Windows PowerShell') =>
  page.getByRole('button', { name: windows ? `${windowsName} 탭 닫기` : /기본 셸 탭 닫기$/ });

/** Asks a window to close, as its close button does: the one drawn, or the Mac's own. */
export const closeWindow = (page) =>
  mac
    ? page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|close'))
    : page.getByRole('button', { name: '닫기', exact: true }).click();

/**
 * The environment that starts the Mac's zsh with a made-up folder for its own files, under the
 * check's `directory`: the user's startup files do not change the run, and what the check types
 * does not land in the user's history. `first` is a folder of programs that go before the
 * installed ones. Windows shells take none of this.
 */
export function cleanShell(directory, first) {
  if (!mac) return {};
  const folder = path.join(directory, 'zsh');
  mkdirSync(folder, { recursive: true });
  // Read last, after /etc/zprofile has put the system's folders in front.
  writeFileSync(path.join(folder, '.zlogin'), first ? `path=('${first}' $path)\n` : '');
  // A .zshrc keeps zsh from asking a new user to set one up. Its prompt fits a narrow pane: when
  // one that wrapped is resized, zsh draws it again from a row higher and wipes the output there.
  writeFileSync(path.join(folder, '.zshrc'), "PROMPT='%# '\n");
  return { SHELL: '/bin/zsh', ZDOTDIR: folder };
}

/** A shell line that prints `marker`, split so that the typed line itself does not hold it. */
export const sayLine = (marker) => {
  const [head, tail] = [marker.slice(0, 2), marker.slice(2)];
  return windows ? `Write-Output ('${head}' + '${tail}')` : `echo '${head}''${tail}'`;
};

/** A shell line that goes to `folder`, then prints `marker`. */
export const cdLine = (folder, marker) =>
  windows ? `Set-Location '${folder}'; ${sayLine(marker)}` : `cd '${folder}' && ${sayLine(marker)}`;

/** The editor's key to the end of the document. */
export const documentEnd = mac ? 'Meta+ArrowDown' : 'Control+End';

/**
 * Whether a check may save a secret. A Mac has one login Keychain, the person's own, so there it
 * takes their word for it: DACHSTERM_TEST_KEYCHAIN=1.
 */
export const maySaveSecrets = !mac || process.env.DACHSTERM_TEST_KEYCHAIN === '1';
