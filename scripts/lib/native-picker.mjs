import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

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
  '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);' +
  'public delegate bool EnumProc(IntPtr child, IntPtr data);' +
  '[DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr window, EnumProc callback, IntPtr data);' +
  '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,System.Text.StringBuilder b,int n);' +
  '[DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] public static extern IntPtr ReadMessage(IntPtr h,uint msg,IntPtr n,System.Text.StringBuilder b);' +
  'public static IntPtr DefaultEditor(IntPtr dialog, string expected) { IntPtr box=IntPtr.Zero; EnumChildWindows(dialog, delegate(IntPtr h, IntPtr data) {' +
  'var b=new System.Text.StringBuilder(512); GetClassName(h,b,b.Capacity); if(b.ToString().Equals("Edit",StringComparison.OrdinalIgnoreCase)) {' +
  'b.Clear(); ReadMessage(h,13,(IntPtr)b.Capacity,b); if(String.Equals(b.ToString(),expected,StringComparison.OrdinalIgnoreCase) || String.Equals(b.ToString(),System.IO.Path.GetFileNameWithoutExtension(expected),StringComparison.OrdinalIgnoreCase)){box=h;return false;}}return true;},IntPtr.Zero);return box;}'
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
    if (-not $edit -and $env:DACHSTERM_PICK_DEFAULT) {
      # Explorer's save dialog can omit the filename controls from its UIA tree while
      # hidden. Match only the real edit control containing the proposed filename.
      $saveEditor = [DachsTerm.Win32]::DefaultEditor($window, $env:DACHSTERM_PICK_DEFAULT)
      if ($saveEditor -ne [IntPtr]::Zero) { break }
    }
    if (-not $edit) { Start-Sleep -Milliseconds 100 }
  }
  $editor = if ($edit) { [IntPtr]$edit.Current.NativeWindowHandle } else { $saveEditor }
  if (-not $editor -or $editor -eq [IntPtr]::Zero) { throw 'The file or folder name box was not found.' }
  [void][DachsTerm.Win32]::SendMessage($editor, $WM_SETTEXT, [IntPtr]::Zero, $env:DACHSTERM_PICK_FILE)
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
export function answerPicker(appPid, title, file, suggestedName) {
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
        DACHSTERM_PICK_FILE: file
          ? existsSync(file)
            ? realpathSync.native(file)
            : path.join(realpathSync.native(path.dirname(file)), path.basename(file))
          : '',
        DACHSTERM_PICK_DEFAULT: suggestedName ?? '',
        DACHSTERM_PICK_FOLDER: file && existsSync(file) && statSync(file).isDirectory() ? '1' : '0',
      },
    },
  );
  assert.equal(result.status, 0, `file picker automation failed: ${result.stderr}`);
}
