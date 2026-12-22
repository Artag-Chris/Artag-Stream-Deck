param(
  [switch]$Uninstall
)

$regPath = 'HKCU:\Software\Classes\*\shell\ArtagShare'
$helperDir = Join-Path $env:APPDATA 'ArtagStreamDeck'
$helperScript = Join-Path $helperDir 'send-to-share.ps1'

if ($Uninstall) {
  if (Test-Path $regPath) { Remove-Item -Path $regPath -Recurse -Force }
  if (Test-Path $helperScript) { Remove-Item -Path $helperScript -Force }
  Write-Host "Menú contextual 'Enviar con Artag Share' eliminado."
  exit 0
}

New-Item -ItemType Directory -Force -Path $helperDir | Out-Null

$sender = @'
param([string]$FilePath)
Add-Type -AssemblyName System.Windows.Forms
if (-not (Test-Path $FilePath)) {
  [System.Windows.Forms.MessageBox]::Show("Archivo no encontrado: $FilePath", "Artag Share") | Out-Null
  exit 1
}
$cfgPath = Join-Path $env:APPDATA 'ArtagStreamDeck\share.json'
if (-not (Test-Path $cfgPath)) {
  [System.Windows.Forms.MessageBox]::Show("Primero vincula este PC al Share Hub desde Artag Stream Deck.", "Artag Share") | Out-Null
  exit 1
}
try {
  $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
  $file = Get-Item $FilePath
  $sha = (Get-FileHash -Path $FilePath -Algorithm SHA256).Hash.ToLower()
  $headers = @{ Authorization = "Bearer $($cfg.token)"; 'Content-Type' = 'application/json' }
  $body = @{
    fileName = $file.Name
    fileSize = $file.Length
    mimeType = 'application/octet-stream'
    sha256   = $sha
    title    = $file.Name
    targetDeviceIds = @()
  } | ConvertTo-Json
  $init = Invoke-RestMethod -Method Post -Uri "$($cfg.hubUrl)/api/files/init" -Headers $headers -Body $body
  Invoke-WebRequest -Method Put -Uri $init.uploadUrl -InFile $FilePath -ContentType 'application/octet-stream' -UseBasicParsing | Out-Null
  Invoke-RestMethod -Method Post -Uri "$($cfg.hubUrl)/api/files/$($init.item.id)/complete" -Headers $headers -Body '{}' | Out-Null
  [System.Windows.Forms.MessageBox]::Show("Enviado a Artag Share Hub:`n$($file.Name)", "Artag Share") | Out-Null
} catch {
  [System.Windows.Forms.MessageBox]::Show("Error enviando archivo:`n$($_.Exception.Message)", "Artag Share") | Out-Null
  exit 1
}
'@

Set-Content -Path $helperScript -Value $sender -Encoding UTF8

New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name '(Default)' -Value 'Enviar con Artag Share'
New-Item -Path "$regPath\command" -Force | Out-Null
$cmd = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$helperScript`" `"%1`""
Set-ItemProperty -Path "$regPath\command" -Name '(Default)' -Value $cmd

Write-Host "Instalado menú contextual: clic derecho -> 'Enviar con Artag Share' (sin permisos de administrador)."
