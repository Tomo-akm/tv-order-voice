# TV Order Voice (Desktop) — one-time setup (v0.3)
#
# Normally launched by double-clicking install.bat (which handles the
# PowerShell execution policy). Safe to re-run: it updates in place.
#
# What it does:
#   1. copies this folder to %LOCALAPPDATA%\TVOrderVoice
#   2. registers the watcher to start at Windows logon (Startup folder)
#   3. creates a desktop shortcut "TradingView Order Voice" that
#      launches TradingView with the debug port
#   4. (re)starts the watcher and verifies it is running
# No administrator rights are needed.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

function Step($msg) { Write-Host ""; Write-Host "==> $msg" }
function Ok($msg)   { Write-Host "    [OK] $msg" }
function Warn($msg) { Write-Host "    [!]  $msg" }

Write-Host "==============================================="
Write-Host "  TV Order Voice (Desktop) セットアップ"
Write-Host "==============================================="

$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$dst = Join-Path $env:LOCALAPPDATA 'TVOrderVoice'

try {
  # Stop any running watcher FIRST: a running watcher.exe locks its
  # own file, so copying over it would fail on re-install/update.
  $old = @()
  $old += Get-Process -Name 'watcher' -ErrorAction SilentlyContinue
  $old += Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'watcher\.cjs' } |
    ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
  if ($old) {
    Step "古いウォッチャーを停止しています"
    $old | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
    Ok "停止しました"
  }

  Step "ファイルをコピーしています"
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Get-ChildItem -Path $src -Force |
    Where-Object { $_.Name -notin @('watcher.log', 'sea-prep.blob') } |
    ForEach-Object { Copy-Item -Path $_.FullName -Destination $dst -Recurse -Force }
  Ok "コピー先: $dst"

  Step "ウォッチャーを準備しています"
  $watcherExe = Join-Path $dst 'watcher.exe'
  if (Test-Path $watcherExe) {
    $watcherTarget = $watcherExe
    $watcherArgs = ''
    Ok "watcher.exe を使用します (Node.js 不要)"
  } else {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) {
      throw "watcher.exe がなく、Node.js も見つかりません。watcher.exe 入りの配布 zip を使ってください。"
    }
    $watcherTarget = $node
    $watcherArgs = '"' + (Join-Path $dst 'watcher.cjs') + '"'
    Ok "Node.js 経由で起動します"
  }

  Step "自動起動を登録しています"
  $wsh = New-Object -ComObject WScript.Shell
  $startup = [Environment]::GetFolderPath('Startup')
  $lnk = $wsh.CreateShortcut((Join-Path $startup 'TV Order Voice Watcher.lnk'))
  $lnk.TargetPath = $watcherTarget
  $lnk.Arguments = $watcherArgs
  $lnk.WorkingDirectory = $dst
  $lnk.WindowStyle = 7
  $lnk.Description = 'TV Order Voice watcher (auto-attach to TradingView Desktop)'
  $lnk.Save()
  Ok "Windows ログイン時にウォッチャーが自動で起動します"

  Step "デスクトップにショートカットを作成しています"
  $desktop = [Environment]::GetFolderPath('Desktop')
  $lnk2 = $wsh.CreateShortcut((Join-Path $desktop 'TradingView Order Voice.lnk'))
  $lnk2.TargetPath = 'powershell.exe'
  $lnk2.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $dst 'start-tv-voice.ps1') + '"'
  $lnk2.WorkingDirectory = $dst
  $lnk2.Description = 'TradingView Desktop with TV Order Voice'
  $lnk2.Save()
  Ok "「TradingView Order Voice」ショートカットを作成しました"

  Step "ウォッチャーを起動しています"
  if ($watcherArgs) {
    Start-Process -FilePath $watcherTarget -ArgumentList $watcherArgs -WorkingDirectory $dst -WindowStyle Minimized
  } else {
    Start-Process -FilePath $watcherTarget -WorkingDirectory $dst -WindowStyle Minimized
  }
  Start-Sleep -Seconds 3
  $running = $false
  if (Get-Process -Name 'watcher' -ErrorAction SilentlyContinue) { $running = $true }
  $nodeProcs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'watcher\.cjs' }
  if ($nodeProcs) { $running = $true }
  if ($running) { Ok "ウォッチャーが起動しました" } else { Warn "ウォッチャーの起動を確認できませんでした。watcher.log を確認してください: $dst\watcher.log" }

  Write-Host ""
  Write-Host "==============================================="
  Write-Host "  セットアップ完了"
  Write-Host "==============================================="
  Write-Host ""
  Write-Host "これからの使い方:"
  Write-Host "  デスクトップの「TradingView Order Voice」から"
  Write-Host "  TradingView を起動するだけです（タスクバーに"
  Write-Host "  ピン留めしておくと便利です）。"
  Write-Host ""
  Write-Host "  通常のアイコンから起動した場合は音声が効きま"
  Write-Host "  せん。そのときはバルーン通知が出るので、"
  Write-Host "  TradingView を閉じて専用ショートカットから"
  Write-Host "  起動し直してください。"
  Write-Host ""
  Write-Host "  やめたいときは uninstall.bat を実行してください。"
} catch {
  Write-Host ""
  Write-Host "[エラー] セットアップに失敗しました: $($_.Exception.Message)"
}

Write-Host ""
if ([Environment]::UserInteractive) { Read-Host "Enter キーで閉じます" }
