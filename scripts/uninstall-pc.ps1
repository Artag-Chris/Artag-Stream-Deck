# Artag Stream Deck — Desinstalador para PC Windows
$InstallDir = Join-Path $env:LOCALAPPDATA 'ArtagStreamDeck'
$StartupDir = [Environment]::GetFolderPath('Startup')
$Shortcut   = Join-Path $StartupDir 'ArtagStreamDeck.lnk'

Write-Host '[*] Deteniendo Artag Stream Deck PC Server...' -ForegroundColor Yellow
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*ArtagStreamDeck*pc-server*') -or
  ($_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*ArtagStreamDeck*run-server.cmd*')
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}

if (Test-Path $Shortcut) {
  Remove-Item $Shortcut -Force
  Write-Host '[OK] Inicio automatico eliminado.' -ForegroundColor Green
}

if (Test-Path $InstallDir) {
  Remove-Item $InstallDir -Recurse -Force
  Write-Host "[OK] Carpeta $InstallDir eliminada." -ForegroundColor Green
}

Write-Host '[OK] Artag Stream Deck desinstalado de este PC.' -ForegroundColor Green
