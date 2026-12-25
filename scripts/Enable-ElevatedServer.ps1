# Configura la tarea programada 'ArtagStreamDeckServer'.
# Uso:
#   .\scripts\Enable-ElevatedServer.ps1          # Elevado (Bluetooth silencioso / WoL / Pre-Login)
#   .\scripts\Enable-ElevatedServer.ps1 -Limited # Usuario estandar (menor privilegio)
param(
  [string]$InstallDir = '',
  [switch]$Limited
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $Limited -and -not $isAdmin) {
  Write-Host 'ERROR: Abre PowerShell como Administrador o usa -Limited para menor privilegio.' -ForegroundColor Red
  exit 1
}

if (-not $InstallDir) {
  $pfCandidate = if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'ArtagStreamDeck' } else { '' }
  $localCandidate = Join-Path $env:LOCALAPPDATA 'ArtagStreamDeck'
  if ($pfCandidate -and (Test-Path (Join-Path $pfCandidate 'run-server.cmd'))) {
    $InstallDir = $pfCandidate
  } else {
    $InstallDir = $localCandidate
  }
}

$runner = Join-Path $InstallDir 'run-server.cmd'
if (-not (Test-Path $runner)) {
  Write-Host "ERROR: No se encontro $runner" -ForegroundColor Red
  exit 1
}

if (-not $Limited -and $runner.StartsWith($env:LOCALAPPDATA, [StringComparison]::OrdinalIgnoreCase)) {
  Write-Host '[ADVERTENCIA] La instalacion esta en %LOCALAPPDATA%. Se recomienda instalar en Program Files.' -ForegroundColor Yellow
  Write-Host '              Restringiendo ACLs de scripts, dist y dependencias al usuario actual (solo lectura) y Administradores...' -ForegroundColor Yellow
  $targets = @(
    $runner,
    (Join-Path $InstallDir 'start-hidden.vbs'),
    (Join-Path $InstallDir 'run-boot-server.cmd'),
    (Join-Path $InstallDir 'apps\pc-server\dist'),
    (Join-Path $InstallDir 'packages\contracts\dist'),
    (Join-Path $InstallDir 'node_modules')
  )
  foreach ($target in $targets) {
    if (Test-Path $target) {
      if ((Get-Item $target).PSIsContainer) {
        icacls $target /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "${env:USERNAME}:(OI)(CI)RX" | Out-Null
      } else {
        icacls $target /inheritance:r /grant:r "*S-1-5-32-544:F" "*S-1-5-18:F" "${env:USERNAME}:RX" | Out-Null
      }
      if ($LASTEXITCODE -ne 0) {
        Write-Host "[ADVERTENCIA] No se pudo aplicar ACL a $target (exit $LASTEXITCODE)" -ForegroundColor Red
      }
    }
  }
}

$taskName = 'ArtagStreamDeckServer'
$startupLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\ArtagStreamDeck.lnk'

Write-Host '1) Deteniendo instancia actual del servidor...' -ForegroundColor Cyan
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

$runLevel = if ($Limited) { 'Limited' } else { 'Highest' }
Write-Host "3) Registrando tarea '$taskName' (RunLevel: $runLevel)..." -ForegroundColor Cyan
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$runner`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel $runLevel
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null

Write-Host "4) Iniciando '$taskName'..." -ForegroundColor Cyan
Start-ScheduledTask -TaskName $taskName

Start-Sleep -Seconds 2
Write-Host "Listo! Artag Stream Deck Server corriendo con RunLevel $runLevel." -ForegroundColor Green
