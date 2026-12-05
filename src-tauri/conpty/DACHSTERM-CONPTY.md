# DachsTerm ConPTY host (Windows only)

`conpty.dll` and `OpenConsole.exe` are Microsoft's own build of the Windows Terminal
pseudoconsole, unmodified, from the NuGet package `Microsoft.Windows.Console.ConPTY`
(MIT, https://github.com/microsoft/terminal). Version, download URL, SHA-256 of the
package and of each file, and the expected Authenticode signer are pinned in
`conpty.json`. Both files are signed by Microsoft Corporation (Microsoft Code Signing
PCA 2024). `LICENSE` and `NOTICE.md` are the repository's files at tag v1.25.3131.0,
released with this package; `scripts/generate-notices.mjs` adds them to
`licenses/THIRD_PARTY_NOTICES.txt`.

Why: the console host built into Windows does not pass a terminal's reply to an OSC
query back to the program, so Claude Code in a local tab never hears the app's answer
to `ESC]7501;?` and reports no status. This host does.

How it is used: `portable-pty` 0.9 loads `conpty.dll` from the executable's folder and
otherwise uses the system's `CreatePseudoConsole` (`src/win/psuedocon.rs`). The DLL
starts `OpenConsole.exe` from its own folder and falls back to the system `conhost.exe`
when it is missing (`src/winconpty/winconpty.cpp`). `tauri.windows.conf.json` lists
both files as resources mapped to the executable's folder: `tauri-build` copies them
beside the debug and release executables, and the NSIS installer installs, updates and
uninstalls them with the app. macOS builds do not read that file.

Every local tab (PowerShell, cmd, WSL) and `kubectl exec` terminal runs under this host.
The measurements that admitted it are in `docs/design/agent-workflow.md` §2.0.

Check: `node scripts/fetch-conpty.mjs` compares the files with the pinned hashes and,
on Windows, the signer. Download again: `--fetch`. Update: change `version` (and the
`licenseSource` tag) in `conpty.json`, run `--update`, which records the new hashes
only if the signature is Microsoft's, replace `LICENSE` and `NOTICE.md` from the
matching tag, regenerate the notices, and repeat the local-tab measurements before
committing.

## Known differences from the system console host

Measured with 1.25.261109001 in the debug app (hidden window, CDP), against the same build
with the two files removed, in Command Prompt, Windows PowerShell 5.1 (PSReadLine) and Git Bash
started from it; lines of 1.5, 2 and 3 times the width with Hangul and spaces, sent at once as a
start line is, pasted, or typed a character at a time; right after the first prompt, after 2
seconds, and right after a resize; 10 runs each.

- Resize. This host reflows its own screen, the line with the cursor too, and does not draw it
  again; the system host draws the whole screen again. xterm leaves the cursor line alone by
  default, so a prompt wider than the new size was cut off on screen while the shell went on
  writing after its wrapped end. It showed when a tab opened at xterm's unfitted 80×24 and was
  fitted narrower right after its first prompt, as an agent start beside another tab is: the
  folder favorites check failed 6 of 8 runs here and 0 of 8 under the system host. The app turns
  on xterm's `reflowCursorLine` for every terminal under a console host (`consoleHost` in
  `src/features/terminal/transport.ts`); the favorites check then passed 8 of 8 here and 4 of 4
  under the system host. `scripts/test-local-conpty-native.mjs` checks a prompt wider than the
  pane after a resize, which failed before the change.
- Command Prompt's line editing. A wide character (Hangul, CJK) typed while one column is left
  on the row is not drawn: the host sends only the cursor move, and the next character appears in
  the third column of the next row. The command runs as typed, and the next resize draws the row
  right. Typed a character at a time, every such line showed it (32 of 32; none under the system
  host). A line sent in one write, as start lines and pastes are, is drawn whole, and PowerShell
  and Git Bash draw their own lines. The app cannot avoid it; it is kept as a known difference.
- Otherwise the same: ASCII lines in every case, and wide lines sent at once. Git Bash's own
  line editing garbles long Hangul lines typed a character at a time under both hosts.
