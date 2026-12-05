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
