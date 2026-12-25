# Artag Stream Deck

Panel tactil para Android (**Capacitor + Vite + TypeScript**) con servidor Windows en **Arquitectura Hexagonal**, soporte Multi-PC y sistema modular auto-detectado.

## Arquitectura del Monorepo

```text
├── .github/workflows/          # CI: build y tests en cada push/PR
├── packages/
│   └── contracts/              # Contratos TypeScript y protocolo WebSocket compartido
├── apps/
│   ├── pc-server/              # Servidor Windows (domain / application / infrastructure)
│   ├── share-hub/              # Relay privado para compartir texto, enlaces y archivos
│   └── tablet-app/             # App Android nativa (Vite + TypeScript + Capacitor)
├── extensions/
│   └── browser-bridge/         # Extension Manifest V3 (Comet / Chrome / Edge)
├── docs/
│   └── PLAN_MODULOS.md         # Hoja de ruta de modulos y mejoras
└── scripts/
    ├── install-pc.ps1          # Instalador Windows con inicio automatico
    ├── Enable-ElevatedServer.ps1 # Configura tarea elevada opcional para BT via pnputil
    └── uninstall-pc.ps1        # Desinstalador limpio para Windows
```

## Modulos Incluidos (10)

1. **YouTube (`youtube`):** abrir/enfocar pestana, reproduccion, volumen propio, estado en vivo, busqueda y selector de pestanas via extension.
2. **Steam (`steam`):** auto-detectado si Steam esta instalado; biblioteca, lanzar/instalar/cerrar juegos, amigos y gestor de mods.
3. **RecompLauncher (`recomp`):** auto-detectado si RecompLauncher esta instalado; perfil, juegos, catalogo, mods/saves y ejecucion.
4. **Utilidades PC (`system`):** volumen maestro/microfono, energia, estado de hardware, Gaming HUD, capturas, explorador de archivos y escritorio remoto.
5. **Agentes IA (`agents`):** Antigravity y OpenCode: chat en vivo, permisos pendientes, configuracion y alertas.
6. **Camaras & Sensor (`cameras`):** camaras IP/Proxmox en vivo, armado/desarmado y alertas de movimiento.
7. **Macros & Lanzador (`macros`):** botones configurables para apps, URLs, carpetas, atajos y texto.
8. **OBS Studio (`obs`):** auto-detectado si OBS esta instalado; escenas, stream, grabacion, camara virtual, transiciones y mezclador de audio.
9. **Share Hub (`share`):** envio de texto, enlaces, archivos y sincronizacion de portapapeles en red privada (Tailscale).
10. **Dispositivos (`devices`):** inventario multi-equipo (PC, tablets, celulares), perifericos BT/BLE/USB/2.4 GHz, baterias HFP/BLE/input, alertas al 20%/10%, inspeccion de hardware y transferencia Bluetooth entre equipos (btcom en Windows, Shizuku en Android 15).

## Instalar en PC Windows

En PowerShell (recomendado ejecutar como Administrador para configurar Firewall, WoL, Pre-Login y desconexion silenciosa de Bluetooth):

```powershell
irm https://raw.githubusercontent.com/Artag-Chris/Artag-Stream-Deck/main/scripts/install-pc.ps1 | iex
```

Para desinstalar:

```powershell
irm https://raw.githubusercontent.com/Artag-Chris/Artag-Stream-Deck/main/scripts/uninstall-pc.ps1 | iex
```

## Desarrollo Local

```powershell
npm install
npm run build
npm test
npm run start:server
```

Requisitos opcionales:
- `ffmpeg` (`winget install Gyan.FFmpeg`) para capturas y escritorio remoto.
- `Bluetooth Command Line Tools` (`btcom.exe`) para desconectar/conectar audio Bluetooth en Windows sin elevar todo el servidor.
- `Shizuku` en Android 14/15 para conectar/desconectar perfiles Bluetooth en silencio desde el dispositivo movil.
