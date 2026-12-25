# Artag Stream Deck — Instalador 1-Comando para Windows
# Uso remoto:
#   irm https://raw.githubusercontent.com/Artag-Chris/Artag-Stream-Deck/main/scripts/install-pc.ps1 | iex

$ErrorActionPreference = 'Stop'

$RepoUrl    = 'https://github.com/Artag-Chris/Artag-Stream-Deck.git'
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$DefaultInstallDir = if ($isAdmin -and $env:ProgramFiles) {
  Join-Path $env:ProgramFiles 'ArtagStreamDeck'
} else {
  Join-Path $env:LOCALAPPDATA 'ArtagStreamDeck'
}
$InstallDir = if ($env:ARTAG_INSTALL_DIR) { $env:ARTAG_INSTALL_DIR } else { $DefaultInstallDir }
$Port       = if ($env:PORT) { $env:PORT } else { '3030' }
$StartupDir = [Environment]::GetFolderPath('Startup')
$VbsPath    = Join-Path $InstallDir 'start-hidden.vbs'
$RunnerPath = Join-Path $InstallDir 'run-server.cmd'
$Shortcut   = Join-Path $StartupDir 'ArtagStreamDeck.lnk'

Write-Host ''
Write-Host '=================================================' -ForegroundColor Cyan
Write-Host '   Artag Stream Deck — Instalador para PC        ' -ForegroundColor Cyan
Write-Host '=================================================' -ForegroundColor Cyan
if ($isAdmin) {
  Write-Host '[OK] Ejecutando como Administrador (instalacion completa + Bluetooth + WoL + Pre-Login)' -ForegroundColor Green
} else {
  Write-Host '[i] Ejecutando sin permisos de Administrador.' -ForegroundColor Yellow
  Write-Host '    Para configurar Firewall, Modo Pre-Login, Wake-on-LAN, auto-suspension' -ForegroundColor Yellow
  Write-Host '    y desconexion silenciosa de Bluetooth (modulo Dispositivos -> Pasar a...),' -ForegroundColor Yellow
  Write-Host '    ejecuta PowerShell como Administrador y vuelve a correr este comando.' -ForegroundColor Yellow
}
Write-Host ''

# 1. Verificar Git y Node.js
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host '[!] Git no esta instalado. Instalalo con: winget install Git.Git' -ForegroundColor Red
  exit 1
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host '[!] Node.js no esta instalado. Instalalo con: winget install OpenJS.NodeJS.LTS' -ForegroundColor Red
  exit 1
}

$nodeExe = (Get-Command node).Source
Write-Host "[OK] Git encontrado" -ForegroundColor Green
Write-Host "[OK] Node.js encontrado ($nodeExe)" -ForegroundColor Green

# 2. Detener instancia previa del servidor si existe
$serverTaskName = 'ArtagStreamDeckServer'
try {
  if (Get-ScheduledTask -TaskName $serverTaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $serverTaskName -ErrorAction SilentlyContinue | Out-Null
  }
} catch {}
$existingConn = Get-NetTCPConnection -LocalPort ([int]$Port) -State Listen -ErrorAction SilentlyContinue
if ($existingConn) {
  foreach ($c in $existingConn) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
    if ($proc -and $proc.Name -eq 'node.exe' -and $proc.CommandLine -like '*pc-server*') {
      Write-Host "[*] Deteniendo instancia anterior del servidor (PID $($proc.ProcessId))..." -ForegroundColor Yellow
      Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
      Start-Sleep -Milliseconds 600
    }
  }
}

# 3. Clonar o actualizar repositorio
if (Test-Path (Join-Path $InstallDir '.git')) {
  Write-Host "[*] Actualizando repositorio en $InstallDir..." -ForegroundColor Cyan
  Push-Location $InstallDir
  git pull origin main
  Pop-Location
} else {
  if (Test-Path $InstallDir) {
    Remove-Item -Recurse -Force $InstallDir
  }
  Write-Host "[*] Clonando Artag Stream Deck en $InstallDir..." -ForegroundColor Cyan
  git clone $RepoUrl $InstallDir
}

# 4. Instalar dependencias y compilar servidor PC
Write-Host '[*] Instalando dependencias y compilando servidor PC...' -ForegroundColor Cyan
Push-Location $InstallDir
if (Test-Path 'package-lock.json') {
  npm ci --no-audit --no-fund
} else {
  npm install --no-audit --no-fund
}
npm run build:contracts
npm run build:server
Pop-Location

# 5. Crear scripts de arranque silencioso con auto-reinicio (sobrevive a reinicios de Windows)
$runnerContent = @"
@echo off
cd /d "$InstallDir"
:loop
"$nodeExe" "$InstallDir\apps\pc-server\dist\index.js" >> "$InstallDir\server.log" 2>&1
timeout /t 5 /nobreak >nul
goto loop
"@
Set-Content -Path $RunnerPath -Value $runnerContent -Encoding ASCII

$vbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run """$RunnerPath""", 0, False
"@
Set-Content -Path $VbsPath -Value $vbsContent -Encoding ASCII

# 5b. Crear utilidad de 1 clic para generar nuevos codigos de emparejamiento (6 digitos)
$pairCmdPath = Join-Path $InstallDir 'Nuevo-Codigo-Emparejamiento.cmd'
$pairCmdContent = @"
@echo off
title Artag Stream Deck - Codigo de Emparejamiento
powershell -NoProfile -Command "try { `$r = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:$Port/api/pair/code' -TimeoutSec 5; Write-Host ''; Write-Host '=================================================' -ForegroundColor Cyan; Write-Host ('   CODIGO DE EMPAREJAMIENTO: ' + `$r.code) -ForegroundColor Yellow; Write-Host '   Valido por 5 minutos (un solo uso)' -ForegroundColor White; Write-Host '=================================================' -ForegroundColor Cyan; Write-Host '' } catch { Write-Host '[!] No se pudo conectar al servidor local en puerto $Port.' -ForegroundColor Red }"
pause
"@
Set-Content -Path $pairCmdPath -Value $pairCmdContent -Encoding ASCII

# Registrar inicio automatico:
# - Con Admin: tarea programada elevada (RunLevel Highest) para permitir desconexion silenciosa Bluetooth (pnputil)
# - Sin Admin: acceso directo en carpeta Inicio (fallback sin elevacion)
$wshell = New-Object -ComObject WScript.Shell
$serverAdminStatus = 'NO (requiere Admin para desconexion silenciosa Bluetooth)'
$useElevatedTask = $false

if ($isAdmin) {
  try {
    if (Test-Path $Shortcut) {
      Remove-Item $Shortcut -Force -ErrorAction SilentlyContinue
    }
    $srvAction = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$RunnerPath`"" -WorkingDirectory $InstallDir
    $srvTrigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $srvPrincipal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
    $srvSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $serverTaskName -Action $srvAction -Trigger $srvTrigger -Principal $srvPrincipal -Settings $srvSettings -Force -ErrorAction Stop | Out-Null
    $useElevatedTask = $true
    $serverAdminStatus = 'ACTIVO (RunLevel Highest - Bluetooth silencioso OK)'
    Write-Host "[OK] Inicio automatico elevado configurado: $serverTaskName (RunLevel Highest)" -ForegroundColor Green
  } catch {
    Write-Host '[!] No se pudo crear la tarea elevada; usando acceso directo en Inicio.' -ForegroundColor Yellow
  }
}

if (-not $useElevatedTask) {
  $lnk = $wshell.CreateShortcut($Shortcut)
  $lnk.TargetPath = 'wscript.exe'
  $lnk.Arguments = "`"$VbsPath`""
  $lnk.WorkingDirectory = $InstallDir
  $lnk.Description = 'Artag Stream Deck PC Server'
  $lnk.Save()
  Write-Host "[OK] Inicio automatico configurado (sobrevive a reinicios): $Shortcut" -ForegroundColor Green
  Write-Host '[!] Sin modo Administrador: para pasar audifonos/bafles Bluetooth en silencio desde el PC,' -ForegroundColor Yellow
  Write-Host '    ejecuta este instalador como Administrador o instala btcom.exe.' -ForegroundColor Yellow
}

try {
  $desktopDir = [Environment]::GetFolderPath('Desktop')
  $pairShortcut = $wshell.CreateShortcut((Join-Path $desktopDir 'Generar Codigo StreamDeck.lnk'))
  $pairShortcut.TargetPath = $pairCmdPath
  $pairShortcut.WorkingDirectory = $InstallDir
  $pairShortcut.Description = 'Generar codigo de 6 digitos para vincular Artag Stream Deck'
  $pairShortcut.Save()
} catch {}

# 5c. Crear modo Pre-Login (arranca al encender el PC antes de iniciar sesion en Windows)
$BootRunnerPath = Join-Path $InstallDir 'run-boot-server.cmd'
$UserAuthFile   = Join-Path $env:APPDATA 'ArtagStreamDeck\auth.json'
$bootRunnerContent = @"
@echo off
cd /d "$InstallDir"
set "ARTAG_BOOT_MODE=1"
set "ARTAG_AUTH_FILE=$UserAuthFile"
set "PORT=$Port"
:loop
"$nodeExe" "$InstallDir\apps\pc-server\dist\index.js" >> "$InstallDir\server-boot.log" 2>&1
if "%ERRORLEVEL%"=="0" exit /b 0
timeout /t 5 /nobreak >nul
goto loop
"@
Set-Content -Path $BootRunnerPath -Value $bootRunnerContent -Encoding ASCII

$preLoginStatus = 'No configurado (requiere Admin)'
try {
  $taskName = 'ArtagStreamDeck-PreLogin'
  $action   = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$BootRunnerPath`"" -WorkingDirectory $InstallDir
  $trigger  = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force -ErrorAction Stop | Out-Null
  $preLoginStatus = 'ACTIVO (AtStartup como SYSTEM)'
  Write-Host "[OK] Modo Pre-Login (AtStartup como SYSTEM) registrado: $taskName" -ForegroundColor Green
} catch {
  Write-Host "[i] Para activar el modo Pre-Login (apagar PC / reiniciar Sunshine antes de iniciar sesion), ejecuta este instalador en PowerShell como Administrador." -ForegroundColor Yellow
}

# 5d. Configurar Wake-on-LAN (adaptador fisico + Fast Startup OFF) y Auto-suspension desatendida (15 min)
$wolMac = $null
$wolAdapterName = $null
$wolStatus = 'No configurado (requiere Admin)'
$unattendedStatus = 'No configurado (requiere Admin)'

try {
  $physAdapters = Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' }
  $targetAdapter = $physAdapters | Where-Object { $_.MediaType -eq '802.3' -and $_.Name -notlike '*Wi-Fi*' -and $_.InterfaceDescription -notlike '*Wireless*' } | Select-Object -First 1
  if (-not $targetAdapter) {
    $targetAdapter = $physAdapters | Select-Object -First 1
  }
  if ($targetAdapter) {
    $wolMac = ($targetAdapter.MacAddress -replace '-', ':').ToUpper()
    $wolAdapterName = "$($targetAdapter.Name) ($($targetAdapter.InterfaceDescription))"
  }
} catch {}

if ($isAdmin) {
  # Wake-on-LAN en Windows
  if ($targetAdapter) {
    try {
      Set-NetAdapterPowerManagement -Name $targetAdapter.Name -WakeOnMagicPacket Enabled -ErrorAction SilentlyContinue | Out-Null
      Set-NetAdapterAdvancedProperty -Name $targetAdapter.Name -RegistryKeyword '*WakeOnMagicPacket' -RegistryValue 1 -ErrorAction SilentlyContinue | Out-Null
      powercfg /deviceenablewake "$($targetAdapter.InterfaceDescription)" 2>$null | Out-Null
      # Desactivar Inicio Rapido (Fast Startup) porque impide Wake-on-LAN tras apagar Windows
      $powerReg = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power'
      if (Test-Path $powerReg) {
        Set-ItemProperty -Path $powerReg -Name 'HiberbootEnabled' -Value 0 -ErrorAction SilentlyContinue
      }
      $wolStatus = "CONFIGURADO en $($targetAdapter.Name) (Fast Startup OFF)"
      Write-Host "[OK] Wake-on-LAN habilitado en '$($targetAdapter.Name)' ($wolMac) y Fast Startup desactivado" -ForegroundColor Green
    } catch {
      $wolStatus = 'Parcial (revisa propiedades del adaptador)'
      Write-Host "[i] No se pudieron aplicar todas las propiedades WoL en $($targetAdapter.Name)." -ForegroundColor Yellow
    }
  } else {
    $wolStatus = 'No se detecto adaptador fisico activo'
  }

  # Auto-suspension desatendida (15 min = 900 seg) si el PC enciende por WoL y nadie inicia sesion
  try {
    $subSleep = '238c9fa8-0aad-41ed-83f4-97be242c8f20'
    $setUnattended = '7bc4a2f9-d8fc-4469-b07b-33eb785aaca0'
    $unattendedReg = "HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerSettings\$subSleep\$setUnattended"
    if (Test-Path $unattendedReg) {
      Set-ItemProperty -Path $unattendedReg -Name 'Attributes' -Value 2 -ErrorAction SilentlyContinue
    }
    powercfg /setacvalueindex SCHEME_CURRENT $subSleep $setUnattended 900 2>$null | Out-Null
    powercfg /setactive SCHEME_CURRENT 2>$null | Out-Null
    $unattendedStatus = '15 min (AC)'
    Write-Host '[OK] Auto-suspension desatendida configurada en 15 min (proteccion WoL)' -ForegroundColor Green
  } catch {
    $unattendedStatus = 'No aplicado'
  }
}

# 6. Intentar abrir puerto en Firewall de Windows (si tiene permisos de administrador)
try {
  $ruleName = "Artag Stream Deck Server (TCP $Port)"
  $existingRule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
  if (-not $existingRule) {
    New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort ([int]$Port) -Action Allow -Profile Private -ErrorAction Stop | Out-Null
    Write-Host "[OK] Regla de Firewall creada para TCP $Port" -ForegroundColor Green
  } else {
    Write-Host "[OK] Regla de Firewall ya existe para TCP $Port" -ForegroundColor Green
  }
} catch {
  Write-Host "[i] Si la tablet no logra conectar desde Wi-Fi, permite el puerto TCP $Port en Windows Firewall (ejecutando PowerShell como Administrador):" -ForegroundColor Yellow
  Write-Host "    New-NetFirewallRule -DisplayName 'Artag Stream Deck' -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private" -ForegroundColor DarkGray
}

# 6b. Instalar Tailscale (red privada remota) si no existe
$tailscaleExe = 'C:\Program Files\Tailscale\tailscale.exe'
if (-not (Test-Path $tailscaleExe) -and -not (Get-Command tailscale -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host '[*] Instalando Tailscale (conexion remota segura fuera de casa)...' -ForegroundColor Cyan
    try {
      winget install --id Tailscale.Tailscale --exact --accept-package-agreements --accept-source-agreements
      Write-Host '[OK] Tailscale instalado (inicia sesion en Tailscale para obtener tu IP 100.x.y.z)' -ForegroundColor Green
    } catch {
      Write-Host '[i] No se pudo instalar Tailscale automaticamente. Instalalo con: winget install Tailscale.Tailscale' -ForegroundColor Yellow
    }
  }
} else {
  Write-Host '[OK] Tailscale ya esta instalado' -ForegroundColor Green
}

# 6c. Instalar Sunshine + ViGEmBus (servidor y mando virtual Xbox/PS4 para Moonlight Game Streaming)
$vigemDev = Get-PnpDevice -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -like '*ViGEm*' -or $_.InstanceId -like '*ViGEm*' }
if (-not $vigemDev) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host '[*] Instalando ViGEmBus (driver de mando virtual Xbox/DualShock para controles tactiles de Moonlight)...' -ForegroundColor Cyan
    try {
      winget install --id ViGEm.ViGEmBus --exact --accept-package-agreements --accept-source-agreements
      Write-Host '[OK] ViGEmBus instalado' -ForegroundColor Green
    } catch {
      Write-Host '[i] No se pudo instalar ViGEmBus automaticamente. Instalalo con: winget install ViGEm.ViGEmBus' -ForegroundColor Yellow
    }
  }
} else {
  Write-Host '[OK] ViGEmBus (mando virtual) ya esta instalado' -ForegroundColor Green
}

$sunshineExe = 'C:\Program Files\Sunshine\sunshine.exe'
$sunshineSvc = Get-Service -Name '*sunshine*' -ErrorAction SilentlyContinue
if (-not (Test-Path $sunshineExe) -and -not $sunshineSvc) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host '[*] Instalando Sunshine (servidor para Moonlight Game Streaming)...' -ForegroundColor Cyan
    try {
      winget install --id LizardByte.Sunshine --exact --accept-package-agreements --accept-source-agreements
      Write-Host '[OK] Sunshine instalado (empareja Moonlight en https://localhost:47990/pin)' -ForegroundColor Green
    } catch {
      Write-Host '[i] No se pudo instalar Sunshine automaticamente. Puedes instalarlo luego con: winget install LizardByte.Sunshine' -ForegroundColor Yellow
    }
  } else {
    Write-Host '[i] winget no disponible: instala Sunshine manualmente desde https://github.com/LizardByte/Sunshine/releases' -ForegroundColor Yellow
  }
} else {
  Write-Host '[OK] Sunshine (Moonlight Server) ya esta instalado' -ForegroundColor Green
}

# 7. Iniciar servidor ahora mismo en segundo plano
Write-Host '[*] Iniciando Artag Stream Deck PC Server...' -ForegroundColor Cyan
if ($useElevatedTask) {
  Start-ScheduledTask -TaskName $serverTaskName
} else {
  Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$VbsPath`""
}
Start-Sleep -Seconds 3

# 8. Verificar salud, modulos detectados, IP local y codigo de emparejamiento
$health = $null
try {
  $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5
} catch {}

$modules = @()
try {
  $modRes = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/modules" -TimeoutSec 5
  $modules = $modRes.modules | ForEach-Object { $_.name }
} catch {}

$pairCode = $null
try {
  $pairRes = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$Port/api/pair/code" -TimeoutSec 5
  $pairCode = $pairRes.code
} catch {}

$localIp = if ($health -and $health.telemetry.ip) {
  $health.telemetry.ip
} else {
  (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like '192.168.*' -or $_.IPAddress -like '10.*' } | Select-Object -First 1).IPAddress
}
if (-not $localIp) { $localIp = '127.0.0.1' }

$tailscaleIp = $null
try {
  if (Test-Path 'C:\Program Files\Tailscale\tailscale.exe') {
    $tsOut = (& 'C:\Program Files\Tailscale\tailscale.exe' ip -4 2>$null | Select-Object -First 1)
    if ($tsOut) { $tailscaleIp = $tsOut.Trim() }
  }
} catch {}

Write-Host ''
Write-Host '=================================================' -ForegroundColor Green
Write-Host '   INSTALACION COMPLETADA CON EXITO (v2.2.0)     ' -ForegroundColor Green
Write-Host '=================================================' -ForegroundColor Green
Write-Host "  Nombre del PC  : $env:COMPUTERNAME" -ForegroundColor White
Write-Host "  IP Casa (Wi-Fi): ${localIp}:${Port}" -ForegroundColor Yellow
if ($tailscaleIp) {
  Write-Host "  IP Tailscale   : ${tailscaleIp}:${Port}" -ForegroundColor Cyan
} else {
  Write-Host "  IP Tailscale   : (Abre Tailscale e inicia sesion para ver tu IP 100.x.y.z)" -ForegroundColor DarkYellow
}
if ($wolMac) {
  Write-Host "  MAC (WoL)      : $wolMac  [$wolAdapterName]" -ForegroundColor Magenta
}
Write-Host "  Wake-on-LAN    : $wolStatus" -ForegroundColor $(if ($wolStatus -like 'CONFIGURADO*') { 'Green' } else { 'Yellow' })
Write-Host "  Modo Admin BT  : $serverAdminStatus" -ForegroundColor $(if ($useElevatedTask) { 'Green' } else { 'Yellow' })
Write-Host "  Modo Pre-Login : $preLoginStatus" -ForegroundColor $(if ($preLoginStatus -like 'ACTIVO*') { 'Green' } else { 'Yellow' })
Write-Host "  Auto-Suspender : $unattendedStatus" -ForegroundColor $(if ($unattendedStatus -eq '15 min (AC)') { 'Green' } else { 'Yellow' })
if ($pairCode) {
  Write-Host "  Codigo Vincular: $pairCode  (valido 5 min)" -ForegroundColor Magenta
}
Write-Host "  Estado Server  : $(if ($health.ok) { 'ONLINE (Auth segura activa)' } else { 'Iniciando...' })" -ForegroundColor Green
if ($modules.Count -gt 0) {
  Write-Host "  Modulos activos: $($modules -join ', ')" -ForegroundColor Cyan
}
Write-Host "  Generar codigo : $pairCmdPath" -ForegroundColor DarkGray
Write-Host "  Moonlight PIN  : https://localhost:47990/pin (Sunshine)" -ForegroundColor Cyan
Write-Host "  Logs           : $InstallDir\server.log" -ForegroundColor DarkGray
Write-Host '=================================================' -ForegroundColor Green
Write-Host ''
Write-Host 'En tu celular o tablet -> Ajustes (engranaje) -> Agregar nuevo PC:' -ForegroundColor White
Write-Host "  1. IP Local    : ${localIp}:${Port}" -ForegroundColor Yellow
if ($tailscaleIp) {
  Write-Host "  2. IP Tailscale: ${tailscaleIp}:${Port}" -ForegroundColor Cyan
}
if ($wolMac) {
  Write-Host "  3. MAC WoL     : $wolMac" -ForegroundColor Magenta
}
if ($pairCode) {
  Write-Host "  4. Toca 'Vincular' e ingresa el codigo: $pairCode" -ForegroundColor Magenta
}
Write-Host '  * Recuerda activar "Wake on PCI-E / PME" en la BIOS de este PC para WoL.' -ForegroundColor DarkGray
Write-Host ''

$extDir = Join-Path $InstallDir 'extensions\browser-bridge'
if (Test-Path $extDir) {
  try { Set-Clipboard -Value $extDir } catch {}
  Write-Host 'Para activar control completo de YouTube y cerrar pestanas en el navegador:' -ForegroundColor Cyan
  Write-Host '  1. Abre chrome://extensions (o comet://extensions / edge://extensions)' -ForegroundColor White
  Write-Host '  2. Activa "Modo de desarrollador" -> clic en "Cargar descomprimida"' -ForegroundColor White
  Write-Host "  3. Pega la ruta (ya copiada al portapapeles con Ctrl+V): $extDir" -ForegroundColor Yellow
  Write-Host ''
}
