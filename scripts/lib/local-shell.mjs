// This computer's own shell, in the app's terms, for native scripts that run on both systems.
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
