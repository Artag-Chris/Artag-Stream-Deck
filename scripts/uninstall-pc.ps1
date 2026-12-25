# Artag Stream Deck — Desinstalador para PC Windows
$ErrorActionPreference = 'SilentlyContinue'

$Candidates = @()
if ($env:ARTAG_INSTALL_DIR) { $Candidates += $env:ARTAG_INSTALL_DIR }
if ($env:ProgramFiles) { $Candidates += (Join-Path $env:ProgramFiles 'ArtagStreamDeck') }
if ($env:LOCALAPPDATA) { $Candidates += (Join-Path $env:LOCALAPPDATA 'ArtagStreamDeck') }
$Candidates = $Candidates | Select-Object -Unique

$StartupDir = [Environment]::GetFolderPath('Startup')
$Shortcut   = Join-Path $StartupDir 'ArtagStreamDeck.lnk'

Write-Host '[*] Deteniendo tareas programadas y procesos de Artag Stream Deck...' -ForegroundColor Yellow
foreach ($taskName in @('ArtagStreamDeckServer', 'ArtagStreamDeckBootServer', 'ArtagStreamDeck-PreLogin')) {
  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue | Out-Null
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
    Write-Host "[OK] Tarea programada $taskName eliminada." -ForegroundColor Green
  }
}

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

foreach ($dir in $Candidates) {
  if ($dir -and (Test-Path $dir)) {
    Remove-Item $dir -Recurse -Force
    Write-Host "[OK] Carpeta $dir eliminada." -ForegroundColor Green
  }
}

Write-Host '[OK] Artag Stream Deck desinstalado de este PC.' -ForegroundColor Green
