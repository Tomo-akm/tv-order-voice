# TV Order Voice (Desktop) — uninstall
# Removes the Startup registration, the desktop shortcut, stops the
# watcher, and (after asking) deletes %LOCALAPPDATA%\TVOrderVoice.

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

Write-Host "TV Order Voice (Desktop) をアンインストールします。"

$dst = Join-Path $env:LOCALAPPDATA 'TVOrderVoice'

# Stop the watcher.
$procs = @()
$procs += Get-Process -Name 'watcher' -ErrorAction SilentlyContinue
$procs += Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'watcher\.cjs' } |
  ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
if ($procs) { $procs | Stop-Process -Force -ErrorAction SilentlyContinue; Write-Host "  ウォッチャーを停止しました" }

# Remove shortcuts.
$startupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'TV Order Voice Watcher.lnk'
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'TradingView Order Voice.lnk'
Remove-Item $startupLnk -Force -ErrorAction SilentlyContinue
Remove-Item $desktopLnk -Force -ErrorAction SilentlyContinue
Write-Host "  ショートカットを削除しました"

# Ask about the program folder.
$ans = Read-Host "プログラム本体 ($dst) も削除しますか？ [y/N]"
if ($ans -eq 'y' -or $ans -eq 'Y') {
  Remove-Item $dst -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host "  本体を削除しました"
}

Write-Host "アンインストール完了。"
if ([Environment]::UserInteractive) { Read-Host "Enter キーで閉じます" }
