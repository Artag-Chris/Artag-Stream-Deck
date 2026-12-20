# Artag Stream Deck (v2)

Panel táctil nativo para Android (**Acer Iconia Tab A10**) con servidor Windows en **Arquitectura Hexagonal**, **soporte Multi-PC / Dominios remotos** y sistema **modular enchufable** con auto-detección por PC.

## Arquitectura del Monorepo

```text
├── packages/
│   └── contracts/              # Contratos TypeScript y protocolo WebSocket compartido
├── apps/
│   ├── pc-server/              # Servidor Windows (Arquitectura Hexagonal: domain / application / infrastructure)
│   └── tablet-app/             # App Android nativa (Vite + TypeScript + Capacitor)
├── extensions/
│   └── browser-bridge/         # Extensión Manifest V3 (Comet / Chrome / Edge)
└── scripts/
    ├── install-pc.ps1          # Instalador 1-comando con arranque automático en Windows
    └── uninstall-pc.ps1        # Desinstalador limpio para Windows
```

## Módulos Incluidos (auto-detectados por PC)

1. **YouTube (`youtube`):** abrir/enfocar pestaña, reproducción, volumen propio del player, estado en vivo, buscador directo y **carrusel manual de pestañas/ventanas** con apertura del video en el navegador externo del dispositivo (Comet preferido) desde el segundo actual.
2. **Steam (`steam`):** se activa automáticamente si Steam está instalado; lista instalados + biblioteca completa, lanzar, descargar (`steam://install/`) y cerrar juegos en vivo.
3. **RecompLauncher (`recomp`):** se activa automáticamente si RecompLauncher está instalado; perfil de usuario, juegos instalados, catálogo, carpeta de mods/saves, lanzar y cerrar juegos.
4. **Utilidades PC (`system`):** volumen maestro CoreAudio + mute micrófono, cerrar/traer navegador Comet, energía/apagar/reiniciar, **Estado del PC** (specs, temperaturas CPU/GPU, discos), **Gaming HUD** con gráficas en vivo, **Capturas de pantalla** (se guardan en el PC y se ven en la tablet/móvil con galería y pantalla completa) y **Explorador de Archivos Remoto**, adem\u00e1s de **Escritorio Remoto** (vista en vivo del escritorio con toque = clic, doble toque = abrir, pulsaci\u00f3n larga = clic derecho y arrastre = seleccionar/mover).
5. **Antigravity (`antigravity`):** chat en vivo de conversaciones (`transcript.jsonl`), envío directo de prompts, creación de nuevos hilos y alertas globales (vibración + sonido) al terminar tareas.
6. **Macros & Lanzador (`macros`):** botones configurables desde la tablet para abrir aplicaciones, sitios web y carpetas, enviar atajos de teclado o escribir texto en el PC, con iconos, colores, reordenación y actividad reciente.

---

## Instalar en otro PC Windows (1 comando, sobrevive a reinicios)

En cualquier PC con Windows (con **Git** y **Node.js** instalados), abre **PowerShell** y ejecuta:

```powershell
irm https://raw.githubusercontent.com/Artag-Chris/Artag-Stream-Deck/main/scripts/install-pc.ps1 | iex
```

El instalador automáticamente:
1. Clona o actualiza el código en `%LOCALAPPDATA%\ArtagStreamDeck`.
2. Compila `@artag/contracts` y `@artag/pc-server`.
3. Configura inicio automático silencioso en Windows (**sobrevive a reinicios**).
4. Inicia el servidor en segundo plano, intenta abrir el puerto `3030` en Firewall y te muestra la **IP local exacta (`IP:3030`)** lista para agregar en **Ajustes → Agregar nuevo PC** en tu tablet.

Para desinstalar de un PC:
```powershell
irm https://raw.githubusercontent.com/Artag-Chris/Artag-Stream-Deck/main/scripts/uninstall-pc.ps1 | iex
```

---

> **Capturas de pantalla:** requieren `ffmpeg` en el PC (`winget install Gyan.FFmpeg`). Las capturas y la vista en vivo del escritorio remoto requieren `ffmpeg` en el PC (`winget install Gyan.FFmpeg`). Las capturas se guardan en `%LOCALAPPDATA%\ArtagStreamDeck\screenshots` y se sirven autenticadas al dispositivo. El **gestor de mods** (GameBanana / URL directa) solo muestra mods cuando existe una ficha exacta del juego y cada mod pertenece a ese mismo juego; si no hay ficha exacta, devuelve 0 resultados en lugar de buscar globalmente.

## Desarrollo Local

```powershell
npm install
npm run build
npm test
npm run start:server
```

### Seguridad opcional para acceso remoto por dominio (`wss://`)
Define una variable de entorno `ARTAG_TOKEN=tu_token_secreto` en el PC antes de iniciar el servidor, y coloca ese mismo token en el perfil del PC en la tablet junto a tu dominio (`https://mi-pc.midominio.com`).
