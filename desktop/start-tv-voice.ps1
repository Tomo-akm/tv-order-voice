# TV Order Voice (Desktop) launcher
# Starts TradingView Desktop with the CDP debug port, then the watcher.
# If TradingView is already running WITHOUT the debug port, it cannot be
# attached afterwards (single-instance) — close it first, then re-run.

$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path

function Test-Cdp {
  try {
    $null = Invoke-RestMethod -Uri 'http://127.0.0.1:9222/json/version' -TimeoutSec 2
    return $true
  } catch { return $false }
}

$tv = Get-Process -Name 'TradingView' -ErrorAction SilentlyContinue
if (-not (Test-Cdp)) {
  if ($tv) {
    Write-Host 'TradingView is already running without the debug port.'
    Write-Host 'Close TradingView completely, then run this launcher again.'
    Read-Host 'Press Enter to exit'
    exit 1
  }
  $pkg = Get-AppxPackage -Name 'TradingView.Desktop'
  if (-not $pkg) {
    Write-Host 'TradingView Desktop is not installed.'
    Read-Host 'Press Enter to exit'
    exit 1
  }
  $exe = Join-Path $pkg.InstallLocation 'TradingView.exe'
  Start-Process -FilePath $exe -ArgumentList '--remote-debugging-port=9222'
  Write-Host 'TradingView Desktop starting with debug port 9222...'
  for ($i = 0; $i -lt 20 -and -not (Test-Cdp); $i++) { Start-Sleep -Seconds 1 }
  if (-not (Test-Cdp)) {
    Write-Host 'Debug port did not come up. Start TradingView once normally, close it, and retry.'
    Read-Host 'Press Enter to exit'
    exit 1
  }
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) {
  Write-Host 'node.exe not found in PATH.'
  Read-Host 'Press Enter to exit'
  exit 1
}
Start-Process -FilePath $node -ArgumentList "`"$dir\watcher.mjs`"" -WorkingDirectory $dir -WindowStyle Minimized
Write-Host 'Watcher started (minimized). Order Voice for Desktop is active.'
Start-Sleep -Seconds 2
