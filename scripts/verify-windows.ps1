# -Only web|ui|rust runs one part; windows.yml runs the three side by side.
# DACHSTERM_UI_SHARD=1/3 runs that share of the UI tests.
param([ValidateSet('', 'web', 'ui', 'rust')][string]$Only = '', [switch]$Native, [switch]$Package, [switch]$RequireSigned)
$ErrorActionPreference = 'Stop'
if ($RequireSigned -and -not $Package) { throw '-RequireSigned requires -Package' }
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
Set-Location -LiteralPath $workspace
function Invoke-Check([string]$Program, [string[]]$Arguments) {
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Check failed: $Program $($Arguments -join ' ')" }
}
function Test-Part([string]$Name) { return (-not $Only) -or ($Only -eq $Name) }
Invoke-Check 'node' @('scripts/trim-build-cache.mjs')
if (Test-Part 'web') {
  Invoke-Check 'npm.cmd' @('run', 'typecheck')
  Invoke-Check 'npm.cmd' @('run', 'lint')
  Invoke-Check 'npm.cmd' @('run', 'format:check')
  Invoke-Check 'npm.cmd' @('test')
  Invoke-Check 'npm.cmd' @('run', 'build')
  Invoke-Check 'node' @('scripts/audit-npm.mjs')
}
if (Test-Part 'ui') {
  $ui = @('run', 'test:ui', '--', '--workers=2')
  if ($env:DACHSTERM_UI_SHARD) { $ui += "--shard=$env:DACHSTERM_UI_SHARD" }
  Invoke-Check 'npm.cmd' $ui
}
if (Test-Part 'rust') {
  Invoke-Check 'cargo' @('fmt', '--all', '--check')
  Invoke-Check 'cargo' @('clippy', '--workspace', '--all-targets', '--locked', '--', '-D', 'warnings')
  Invoke-Check 'cargo' @('test', '--workspace', '--locked')
  Invoke-Check 'node' @('scripts/audit-dependencies.mjs')
  Invoke-Check 'node' @('scripts/generate-notices.mjs')
  Invoke-Check 'node' @('scripts/fetch-conpty.mjs')
}
if ($Native) {
  Invoke-Check 'npm.cmd' @('run', 'test:native')
  Invoke-Check 'npm.cmd' @('run', 'test:native:edit')
  Invoke-Check 'npm.cmd' @('run', 'test:native:language')
  Invoke-Check 'npm.cmd' @('run', 'test:named-workspace:ssh')
  Invoke-Check 'npm.cmd' @('run', 'test:git-diff:ssh')
  Invoke-Check 'npm.cmd' @('run', 'test:ssh-key')
  Invoke-Check 'npm.cmd' @('run', 'test:session-log')
  Invoke-Check 'npm.cmd' @('run', 'test:import-detect')
  Invoke-Check 'npm.cmd' @('run', 'test:network-base')
  Invoke-Check 'npm.cmd' @('run', 'test:port-tools')
  Invoke-Check 'npm.cmd' @('run', 'test:git-settings')
  Invoke-Check 'npm.cmd' @('run', 'test:git-diff')
  Invoke-Check 'npm.cmd' @('run', 'test:git-start')
  Invoke-Check 'npm.cmd' @('run', 'test:file-preview')
  Invoke-Check 'node' @('scripts/test-workspace-native.mjs')
  Invoke-Check 'npm.cmd' @('run', 'test:named-workspace')
  Invoke-Check 'npm.cmd' @('run', 'test:last-work')
  Invoke-Check 'npm.cmd' @('run', 'test:folder-favorites')
  Invoke-Check 'npm.cmd' @('run', 'test:app-resources')
  Invoke-Check 'npm.cmd' @('run', 'test:api-native')
  Invoke-Check 'npm.cmd' @('run', 'test:api-ssh', '--', '--reuse-build')
  Invoke-Check 'npm.cmd' @('run', 'test:local-agent')
  Invoke-Check 'npm.cmd' @('run', 'test:agent-hooks')
  Invoke-Check 'npm.cmd' @('run', 'test:agent-channel')
  Invoke-Check 'npm.cmd' @('run', 'test:local-conpty')
  Invoke-Check 'node' @('scripts/test-maintenance-native.mjs')
  Invoke-Check 'node' @('scripts/test-agent-monitor-native.mjs')
  Invoke-Check 'npm.cmd' @('run', 'test:agent-monitor:ssh')
  Invoke-Check 'npm.cmd' @('run', 'test:agent-channel:ssh')
  Invoke-Check 'node' @('scripts/run-ftp.mjs', '--native')
  try {
    Invoke-Check 'npm.cmd' @('run', 'connect:fixture', '--', 'up')
    Invoke-Check 'npm.cmd' @('run', 'test:connect')
  }
  # A failed start or check leaves no container running either.
  finally { & 'npm.cmd' run connect:fixture -- down }
}
if ($Package) {
  Invoke-Check 'npm.cmd' @('run', 'tauri', '--', 'build', '--bundles', 'nsis')
  $version = (Get-Content -LiteralPath (Join-Path $workspace 'package.json') -Raw | ConvertFrom-Json).version
  $installer = Join-Path $workspace "target\release\bundle\nsis\DachsTerm_${version}_x64-setup.exe"
  $signature = Get-AuthenticodeSignature -LiteralPath $installer
  if ($RequireSigned -and $signature.Status -ne 'Valid') { throw 'Public release refused: valid Authenticode signature required' }
  $manifest = [ordered]@{ version = $version; sha256 = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash; signature = $signature.Status.ToString(); publicReleaseApproved = $false; manualVerification = 'docs/verification/windows-release-checklist.md' }
  $manifest | ConvertTo-Json | Set-Content -LiteralPath "$installer.manifest.json" -Encoding utf8
  & (Join-Path $PSScriptRoot 'test-installer.ps1') -Version $version -Reinstall
  if (-not $?) { throw 'Installer validation failed' }
}
Write-Output 'PASS requested automatic checks. Manual release gates remain separate.'
