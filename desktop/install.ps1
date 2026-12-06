# TV Order Voice (Desktop) — one-time setup
#
# Run once. It will:
#   1. copy this folder to %LOCALAPPDATA%\TVOrderVoice
#   2. register the watcher to start automatically at Windows logon
#      (Startup folder shortcut; the watcher stays resident and
#      attaches whenever TradingView runs with the debug port)
#   3. create a desktop shortcut "TradingView Order Voice" that
#      launches TradingView with the debug port
#
# After setup, daily use is: start TradingView from the
# "TradingView Order Voice" shortcut (pin it to the taskbar if you
# like). If you start TradingView from its normal icon instead, the
# watcher shows a balloon telling you to restart from the shortcut.

$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$dst = Join-Path $env:LOCALAPPDATA 'TVOrderVoice'

Write-Host "Installing to $dst ..."
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Path (Join-Path $src '*') -Destination $dst -Recurse -Force

$wsh = New-Object -ComObject WScript.Shell

# Pick the watcher entry point: standalone exe if built, else Node.
$watcherExe = Join-Path $dst 'watcher.exe'
if (Test-Path $watcherExe) {
  $watcherTarget = $watcherExe
  $watcherArgs = ''
} else {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) {
    Write-Host 'Neither watcher.exe nor node.exe was found. Install Node.js 24 or use the watcher.exe build.'
    Read-Host 'Press Enter to exit'
    exit 1
  }
  $watcherTarget = $node
  $watcherArgs = '"' + (Join-Path $dst 'watcher.cjs') + '"'
}

# 1) Watcher auto-start at logon (Startup folder).
$startup = [Environment]::GetFolderPath('Startup')
$lnk = $wsh.CreateShortcut((Join-Path $startup 'TV Order Voice Watcher.lnk'))
$lnk.TargetPath = $watcherTarget
$lnk.Arguments = $watcherArgs
$lnk.WorkingDirectory = $dst
$lnk.WindowStyle = 7  # minimized
$lnk.Description = 'TV Order Voice watcher (auto-attach to TradingView Desktop)'
$lnk.Save()
Write-Host 'Watcher auto-start registered (Startup folder).'

# 2) Desktop shortcut that launches TradingView with the debug port.
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk2 = $wsh.CreateShortcut((Join-Path $desktop 'TradingView Order Voice.lnk'))
$lnk2.TargetPath = 'powershell.exe'
$lnk2.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $dst 'start-tv-voice.ps1') + '"'
$lnk2.WorkingDirectory = $dst
$lnk2.Description = 'TradingView Desktop with TV Order Voice'
$lnk2.Save()
Write-Host 'Desktop shortcut "TradingView Order Voice" created.'

# 3) Start the watcher right away so no reboot is needed.
if ($watcherArgs) {
  Start-Process -FilePath $watcherTarget -ArgumentList $watcherArgs -WorkingDirectory $dst -WindowStyle Minimized
} else {
  Start-Process -FilePath $watcherTarget -WorkingDirectory $dst -WindowStyle Minimized
}
Write-Host ''
Write-Host 'Setup complete. From now on, start TradingView from the'
Write-Host '"TradingView Order Voice" shortcut on your desktop.'
Read-Host 'Press Enter to close'
