@echo off
title Artag Stream Deck - Generar Codigo de Vinculacion
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "try { " ^
  "  $r = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:3030/api/pair/code' -TimeoutSec 5; " ^
  "  $h = Invoke-RestMethod -Uri 'http://127.0.0.1:3030/api/health' -TimeoutSec 5; " ^
  "  $tsIp = ''; try { if (Test-Path 'C:\Program Files\Tailscale\tailscale.exe') { $tsIp = (& 'C:\Program Files\Tailscale\tailscale.exe' ip -4 2>$null | Select-Object -First 1).Trim() } } catch {}; " ^
  "  Set-Clipboard -Value $r.code; " ^
  "  Write-Host ''; " ^
  "  Write-Host '=================================================' -ForegroundColor Cyan; " ^
  "  Write-Host '   ARTAG STREAM DECK - CODIGO DE VINCULACION     ' -ForegroundColor Cyan; " ^
  "  Write-Host '=================================================' -ForegroundColor Cyan; " ^
  "  Write-Host ''; " ^
  "  Write-Host ('      CODIGO (6 DIGITOS):  ' + $r.code) -ForegroundColor Yellow; " ^
  "  Write-Host '      (Copiado al portapapeles - valido 5 min)   ' -ForegroundColor DarkGray; " ^
  "  Write-Host ''; " ^
  "  Write-Host ('  IP Casa (Wi-Fi)  : ' + $h.telemetry.ip + ':3030') -ForegroundColor Green; " ^
  "  if ($tsIp) { Write-Host ('  IP Tailscale     : ' + $tsIp + ':3030') -ForegroundColor Magenta }; " ^
  "  Write-Host '=================================================' -ForegroundColor Cyan; " ^
  "  Write-Host '' " ^
  "} catch { " ^
  "  Write-Host ''; " ^
  "  Write-Host '[!] El servidor Artag Stream Deck no responde en http://127.0.0.1:3030' -ForegroundColor Red; " ^
  "  Write-Host '' " ^
  "}"
pause
