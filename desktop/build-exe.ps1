# Build watcher.exe (standalone, no Node.js installation needed)
# Requires Node.js 24 on the BUILD machine only.
# Output: watcher.exe next to this script (Node SEA + postject).

$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $dir

node --experimental-sea-config sea-config.json
Copy-Item (Get-Command node).Source 'watcher.exe' -Force
npx -y postject watcher.exe NODE_SEA_BLOB sea-prep.blob --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2

Write-Host 'Built watcher.exe'
Write-Host 'Note: the exe is unsigned (the Node.js signature is invalidated by'
Write-Host 'the injection), so Windows SmartScreen may warn on first run.'
