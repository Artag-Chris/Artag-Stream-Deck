# Ejecutar este script UNA VEZ en PowerShell como Administrador
$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'ERROR: Abre PowerShell como Administrador y vuelve a ejecutar este script.' -ForegroundColor Red
  exit 1
}

$runner = Join-Path $env:LOCALAPPDATA 'ArtagStreamDeck\run-server.cmd'
if (-not (Test-Path $runner)) {
  Write-Host "ERROR: No se encontró $runner" -ForegroundColor Red
  exit 1
}

$taskName = 'ArtagStreamDeckServer'
$startupLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\ArtagStreamDeck.lnk'

Write-Host '1) Deteniendo instancia actual no elevada...' -ForegroundColor Cyan
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*run-server.cmd*') -or
  ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*apps\pc-server\dist\index.js*')
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}

if (Test-Path $startupLnk) {
  Write-Host '2) Quitando acceso directo antiguo de Inicio (para evitar duplicados)...' -ForegroundColor Cyan
  Remove-Item $startupLnk -Force
}

Write-Host "3) Creando tarea programada '$taskName' con privilegios elevados..." -ForegroundColor Cyan
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$runner`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null

Write-Host "4) Iniciando '$taskName'..." -ForegroundColor Cyan
Start-ScheduledTask -TaskName $taskName

Start-Sleep -Seconds 2
Write-Host 'Listo! Artag Stream Deck Server ahora corre como Administrador y arranca solo al iniciar sesión.' -ForegroundColor Green
