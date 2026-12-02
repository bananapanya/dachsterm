# Reads the text of a native message box that the given process shows, prints it, and presses Yes
# or No (IDYES 6, IDNO 7, whatever the Windows display language names them). Native checks use it
# for dialogs outside the web view, which CDP cannot reach. Windows only.
param([Parameter(Mandatory)][int]$ProcessId, [ValidateSet('Yes', 'No')][string]$Button = 'No', [int]$Seconds = 30)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root = [Windows.Automation.AutomationElement]::RootElement
$byProcess = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ProcessIdProperty), $ProcessId
$byClass = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ClassNameProperty), '#32770'
$condition = New-Object Windows.Automation.AndCondition $byProcess, $byClass
$deadline = (Get-Date).AddSeconds($Seconds)
$dialog = $null
while (-not $dialog -and (Get-Date) -lt $deadline) {
  $dialog = $root.FindFirst([Windows.Automation.TreeScope]::Children, $condition)
  # A box owned by the app window is listed under that window, not on the desktop.
  if (-not $dialog) {
    foreach ($window in $root.FindAll([Windows.Automation.TreeScope]::Children, $byProcess)) {
      $dialog = $window.FindFirst([Windows.Automation.TreeScope]::Children, $byClass)
      if ($dialog) { break }
    }
  }
  if (-not $dialog) { Start-Sleep -Milliseconds 250 }
}
if (-not $dialog) { throw 'No native dialog appeared.' }
$wanted = if ($Button -eq 'Yes') { '6' } else { '7' }
$press = $null
# The box is found as soon as its window exists; its buttons can come a moment later.
while (-not $press -and (Get-Date) -lt $deadline) {
  $all = $dialog.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
  foreach ($element in $all) {
    $id = $element.Current.AutomationId
    # A classic message box can show its buttons to UI Automation as panes with the button ids.
    if ($id -eq $wanted -or $id -like "*_$wanted") { $press = $element }
  }
  if (-not $press) { Start-Sleep -Milliseconds 250 }
}
if (-not $press) {
  $seen = ($all | ForEach-Object { "$($_.Current.ControlType.ProgrammaticName)#$($_.Current.AutomationId)" }) -join ', '
  throw "No $Button button in the dialog. Controls: $seen"
}
$texts = @($dialog.Current.Name)
$buttons = @()
foreach ($element in $all) {
  if (-not $element.Current.Name) { continue }
  # Standard button ids (IDOK 1 to IDCONTINUE 11) carry Windows' own labels, in the Windows display
  # language rather than the app's; they are printed apart from the app's title and message.
  if ($element.Current.AutomationId -match '^(\d+)$' -and [int]$Matches[1] -le 11) { $buttons += $element.Current.Name }
  else { $texts += $element.Current.Name }
}
$texts -join "`n"
"BUTTONS: $($buttons -join ' / ')"
$pattern = $null
if ($press.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
  $pattern.Invoke()
} else {
  Add-Type -Namespace Dachs -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'
  # BM_CLICK on the button's own window.
  [void][Dachs.Win]::SendMessage([IntPtr]$press.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
}
