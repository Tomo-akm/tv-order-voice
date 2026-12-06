# TV Order Voice (Desktop) launcher
# Starts TradingView Desktop with the CDP debug port. The watcher is
# normally already resident (install.ps1 registers it at logon); this
# script starts it too if it is not running.
# If TradingView is already running WITHOUT the debug port, it cannot
# be attached afterwards (single-instance) — close it first, then
# re-run this launcher.

$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path

function Test-Cdp {
  try {
    $null = Invoke-RestMethod -Uri 'http://127.0.0.1:9222/json/version' -TimeoutSec 2
    return $true
  } catch { return $false }
}

function Test-Watcher {
  if (Get-Process -Name 'watcher' -ErrorAction SilentlyContinue) { return $true }
  $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
  foreach ($p in $procs) { if ($p.CommandLine -match 'watcher\.cjs') { return $true } }
  return $false
}

function Start-Watcher {
  $exe = Join-Path $dir 'watcher.exe'
  if (Test-Path $exe) {
    Start-Process -FilePath $exe -WorkingDirectory $dir -WindowStyle Minimized
    return
  }
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if ($node) {
    Start-Process -FilePath $node -ArgumentList "`"$dir\watcher.cjs`"" -WorkingDirectory $dir -WindowStyle Minimized
  } else {
    Write-Host 'Neither watcher.exe nor node.exe was found.'
  }
}

function Show-Message($text) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($text, 'TV Order Voice') | Out-Null
  } catch { Write-Host $text }
}

$tv = Get-Process -Name 'TradingView' -ErrorAction SilentlyContinue
if (-not (Test-Cdp)) {
  if ($tv) {
    Show-Message "TradingView が既に起動しています（音声が効かない起動方法です）。`nTradingView を完全に閉じてから、このショートカットでもう一度起動してください。"
    exit 1
  }
  $pkg = Get-AppxPackage -Name 'TradingView.Desktop'
  if (-not $pkg) {
    Show-Message 'TradingView Desktop がインストールされていません。'
    exit 1
  }
  $exePath = Join-Path $pkg.InstallLocation 'TradingView.exe'
  Start-Process -FilePath $exePath -ArgumentList '--remote-debugging-port=9222'
  Write-Host 'TradingView Desktop starting with debug port 9222...'
  for ($i = 0; $i -lt 20 -and -not (Test-Cdp); $i++) { Start-Sleep -Seconds 1 }
  if (-not (Test-Cdp)) {
    Show-Message 'TradingView の起動を確認できませんでした。一度通常どおり起動して閉じてから、もう一度お試しください。'
    exit 1
  }
}

if (-not (Test-Watcher)) { Start-Watcher; Write-Host 'Watcher started.' }
Write-Host 'TV Order Voice for Desktop is active.'
Start-Sleep -Seconds 2
