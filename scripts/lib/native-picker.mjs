import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';

const answerScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$condition = [System.Windows.Automation.PropertyCondition]
$and = [System.Windows.Automation.AndCondition]
$scope = [System.Windows.Automation.TreeScope]
$title = New-Object $condition($ae::NameProperty, $env:DACHSTERM_PICKER_TITLE)
$process = New-Object $condition($ae::ProcessIdProperty, [int]$env:DACHSTERM_APP_PID)
$match = New-Object $and($title, $process)
$dialog = $null
for ($i = 0; $i -lt 100 -and -not $dialog; $i++) {
  $dialog = $ae::RootElement.FindFirst($scope::Children, $match)
  if (-not $dialog) { Start-Sleep -Milliseconds 200 }
}
if (-not $dialog) { throw 'The file picker did not appear.' }
Add-Type -Namespace DachsTerm -Name Win32 -MemberDefinition (
  '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, string l);' +
  '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);'
)
$WM_SETTEXT = 0x000C
$WM_COMMAND = 0x0111
$window = [IntPtr]$dialog.Current.NativeWindowHandle
if ($env:DACHSTERM_PICK_FILE) {
  $controlId = if ($env:DACHSTERM_PICK_FOLDER -eq '1') { '1152' } else { '1148' }
  $byId = New-Object $condition($ae::AutomationIdProperty, $controlId)
  $byClass = New-Object $condition($ae::ClassNameProperty, 'Edit')
  $edit = $null
  for ($i = 0; $i -lt 50 -and -not $edit; $i++) {
    $edit = $dialog.FindFirst($scope::Descendants, (New-Object $and($byId, $byClass)))
    if (-not $edit) { Start-Sleep -Milliseconds 100 }
  }
  if (-not $edit) { throw 'The file or folder name box was not found.' }
  [void][DachsTerm.Win32]::SendMessage([IntPtr]$edit.Current.NativeWindowHandle, $WM_SETTEXT, [IntPtr]::Zero, $env:DACHSTERM_PICK_FILE)
  [void][DachsTerm.Win32]::PostMessage($window, $WM_COMMAND, [IntPtr]1, [IntPtr]::Zero)
  # A folder picker navigates to a typed absolute path first. Accept the current
  # folder only once its breadcrumb shows the directory the test asked for.
  if ($env:DACHSTERM_PICK_FOLDER -eq '1') {
    $address = New-Object $and(
      (New-Object $condition($ae::ClassNameProperty, 'ToolbarWindow32')),
      (New-Object $condition($ae::AutomationIdProperty, '1001'))
    )
    $accepted = $false
    for ($i = 0; $i -lt 100; $i++) {
      $dialog = $ae::RootElement.FindFirst($scope::Children, $match)
      if (-not $dialog) { break }
      $bar = $dialog.FindFirst($scope::Descendants, $address)
      if (-not $accepted -and $bar -and $bar.Current.Name.EndsWith($env:DACHSTERM_PICK_FILE, [StringComparison]::OrdinalIgnoreCase)) {
        [void][DachsTerm.Win32]::PostMessage($window, $WM_COMMAND, [IntPtr]1, [IntPtr]::Zero)
        $accepted = $true
      }
      Start-Sleep -Milliseconds 100
    }
    if ($dialog) { throw 'The folder picker did not accept the requested directory.' }
  }
} else {
  [void][DachsTerm.Win32]::PostMessage($window, $WM_COMMAND, [IntPtr]2, [IntPtr]::Zero)
}
`;

/** Waits for the app's file picker, then chooses `file`, or closes the picker without one. */
export function answerPicker(appPid, title, file) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(answerScript, 'utf16le').toString('base64'),
    ],
    {
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true,
      env: {
        ...process.env,
        DACHSTERM_APP_PID: String(appPid),
        DACHSTERM_PICKER_TITLE: title,
        // Windows TEMP may use an 8.3 alias. The picker always shows the long path.
        DACHSTERM_PICK_FILE: file ? realpathSync.native(file) : '',
        DACHSTERM_PICK_FOLDER: file && statSync(file).isDirectory() ? '1' : '0',
      },
    },
  );
  assert.equal(result.status, 0, `file picker automation failed: ${result.stderr}`);
}
