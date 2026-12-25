# Artag Stream Deck (v2.2.0) — Guía de Handoff y Creación de Nuevos Módulos

> **Propósito de este documento:** Permitir abrir una **nueva conversación limpia en Antigravity** con cero pérdida de contexto y mínimo consumo de tokens, manteniendo intacta la **Arquitectura Hexagonal**, las reglas de seguridad, el diseño responsivo móvil/tablet y la topología de red (LAN + Tailscale + Proxmox Wake-on-LAN + Moonlight).

---

## 1. Prompt Rápido para Iniciar Nueva Conversación

Cuando abras un chat nuevo en Antigravity dentro de este workspace, pega simplemente esto:

```text
Lee docs/HANDOFF_Y_CREACION_DE_MODULOS.md completo antes de empezar. Vamos a continuar desarrollando Artag Stream Deck respetando su Arquitectura Hexagonal, seguridad sin secretos en Git y vistas responsivas (Tablet, Mobile Vertical y Mobile Horizontal). Mi siguiente tarea es: [ESCRIBE AQUÍ TU TAREA]
```

---

## 2. Visión General del Monorepo

- **Repositorio GitHub:** `https://github.com/Artag-Chris/Artag-Stream-Deck.git` (rama `main`)
- **Workspace Local:** `c:\Users\scris\OneDrive\Escritorio\artag stream deck`
- **Paquetes (npm workspaces):**
  1. `packages/contracts` (`@artag/contracts`): Contratos TypeScript puros compartidos entre servidor PC y app Android (`ModuleDescriptor`, `ActionResult`, protocolo WebSocket y tipos/estados iniciales de cada módulo).
  2. `apps/pc-server` (`@artag/pc-server`): Servidor Windows en Node.js + TypeScript con **Arquitectura Hexagonal estricta**, puerto `3030` (`/ws/client`, `/ws/bridge`, `/api/ping`, `/api/health`, `/api/pair`, `/api/pair/code`).
  3. `apps/tablet-app` (`@artag/tablet-app`): Aplicación web/nativa Android (Vite + TypeScript + Capacitor 6, package ID `com.artag.streamdeck`), con puente nativo Java (`MainActivity.java`) y servicio Foreground en segundo plano (`DeckAlertService.java`).
  4. `extensions/browser-bridge`: Extensión Chromium MV3 que conecta el navegador con `ws://127.0.0.1:3030/ws/bridge` (control y multi-pestaña de YouTube, cierre/enfoque de navegador).
  5. `scripts/install-pc.ps1`: Instalador 1-comando para cualquier PC Windows (clona/actualiza repo, compila servidor, registra auto-arranque silencioso `run-server.cmd` + `start-hidden.vbs` en `shell:startup`, crea acceso directo `Generar Codigo StreamDeck.lnk` en Escritorio, abre Firewall TCP 3030 e instala `Tailscale`, `Sunshine` y `ViGEmBus` vía `winget`).

### Módulos actualmente implementados (10)
| ID | Módulo | Capacidades principales | Auto-detección por PC |
|---|---|---|---|
| `youtube` | YouTube | Play/Pause, búsqueda, selección de video, volumen, **carrusel manual de pestañas/ventanas**, **cerrar pestañas (`close_tab`)**, apertura externa del video desde el segundo actual, fallback a teclas multimedia Windows | Siempre activo |
| `steam` | Steam | Cambio dinámico de perfiles (`loginusers.vdf`), amigos online/chat, biblioteca con scroll, **selector visual de disco al instalar**, progreso `.acf` en vivo + alerta al terminar, **`Jugar aquí` (Moonlight)**, **Mods** (GameBanana estricto por juego / URL directa) | `steamLibrary.isInstalled()` |
| `recomp` | RecompLauncher | Perfiles, juegos instalados, catálogo, carpeta mods, lanzar/cerrar juego, **`Stream aquí` (Moonlight)**, **Mods** (GameBanana estricto por juego / URL directa) | `recompAdapter.isInstalled()` |
| `system` | Utilidades PC | Volumen/mute, energía/apagar/reiniciar, apagar pantallas, ajustes de sonido, privacidad/navegador, Specs/temperaturas CPU/GPU, Gaming HUD (FPS), **Capturas de pantalla**, **Explorador de Archivos Remoto**, **Escritorio Remoto** interactivo (`/api/desktop/frame`) | Siempre activo |
| `agents` | Agentes IA | Multi-harness (**Antigravity** y **OpenCode** Desktop/`serve`), cola resiliente FIFO `promptOutbox` con ACK y deduplicación `clientMsgId`, SSE en tiempo real, modelos/agentes, permisos/formularios, auto-launch de OpenCode des-elevado (`explorer.exe`), alias `antigravity → agents` | Siempre activo |
| `macros` | Macros & Lanzador | Botones configurables (app, URL, carpeta, atajo de teclado, texto), iconos/colores, reordenación, historial de ejecuciones y persistencia local en `%APPDATA%\ArtagStreamDeck\macros.json` | Siempre activo en PC Windows (no en bootMode) |
| `obs` | OBS Studio | Escenas, salidas (stream/grabación), transiciones y mezclador de audio vía WebSocket | `obsAdapter.isInstalled()` |
| `cameras` | Cámaras | Vista en vivo vía relay, sensor de movimiento, notificaciones y apertura en navegador del PC | Siempre activo |
| `share` | Share Hub | Envío/descarga de archivos (RustFS S3, máx 10 GB), texto/enlaces, portapapeles sincronizado y modo directo tablet/celular | Siempre activo |
| `devices` | Dispositivos | Inventario multi-host (PC, tablet, celular), baterías y alertas (20% / 10%), timeout online/offline, desconexión remota, transferencia Bluetooth, alias/categorías/protección por MAC y perfiles de 1 toque | Siempre activo |

---

## 3. Arquitectura Hexagonal (Regla de Oro)

```mermaid
flowchart LR
  subgraph Android["App Android (apps/tablet-app)"]
    UI["Views (HomeView + *View.ts)"] --> Store["AppStore.ts"]
    Store --> PortInClient["DeckClientPort"]
    PortInClient --> WSClient["WebSocketDeckClient.ts"]
    Store --> Native["window.ArtagNative (MainActivity.java)"]
  end

  subgraph Contracts["@artag/contracts"]
    Types["ModuleDescriptor + ActionResult + *State"]
  end

  subgraph Server["PC Server (apps/pc-server)"]
    WSGate["WebSocketGateway.ts (Adapter IN)"] --> Auth["AuthPort / LocalAuthAdapter"]
    WSGate --> Orch["DeckOrchestratorService.ts"]
    Orch --> ModPort["DeckModulePort (*Module.ts)"]
    ModPort --> OutPort["domain/ports/out/*Port.ts"]
    OutPort --> OutAdapter["infrastructure/adapters/out/*Adapter.ts"]
  end

  WSClient <-->|"WS /ws/client?token=..."| WSGate
```

**Reglas inquebrantables:**
1. `domain/ports/` **jamás** importa detalles de Windows, PowerShell, `fs`, `child_process` ni WebSockets.
2. `application/modules/<modulo>/` implementa `DeckModulePort` dependiendo **únicamente** de interfaces en `domain/ports/out/` y tipos de `@artag/contracts` (así se testea con mocks puros en milisegundos).
3. Todo comando de sistema operativo, PowerShell, registro de Windows, C# P/Invoke o HTTP externo vive exclusivamente en `infrastructure/adapters/out/`.
4. Si un módulo depende de un programa instalable (ej. OBS, Spotify, Discord, Epic Games), su adaptador **debe** exponer `isInstalled(): boolean` y registrarse condicionalmente en `apps/pc-server/src/bootstrap.ts`. Cuando la app Android cambia de un PC a otro, recibe el mensaje `hello` con `msg.modules` y renderiza dinámicamente **solo los módulos disponibles en ese PC**.

---

## 4. Guía Paso a Paso: Cómo Crear un Nuevo Módulo

Supongamos que queremos crear un módulo `spotify` (o `obs`, `discord`, etc.). Sigue exactamente estos **8 pasos**:

### Paso 1 — Contrato compartido (`packages/contracts`)
1. Crea `packages/contracts/src/modules/spotify.ts`:
   ```ts
   export interface SpotifyState {
     running: boolean;
     playing: boolean;
     trackTitle: string;
     artist: string;
     volume: number;
   }

   export const INITIAL_SPOTIFY_STATE: SpotifyState = {
     running: false,
     playing: false,
     trackTitle: 'Sin reproducción',
     artist: '-',
     volume: 100,
   };
   ```
2. Re-expórtalo en `packages/contracts/src/index.ts`:
   ```ts
   export * from './modules/spotify.js';
   ```

### Paso 2 — Puerto de salida en Dominio (`apps/pc-server/src/domain/ports/out`)
Crea `apps/pc-server/src/domain/ports/out/SpotifyPort.ts`:
```ts
import type { SpotifyState } from '@artag/contracts';

export interface SpotifyPort {
  isInstalled(): boolean;
  getSnapshot(): Promise<SpotifyState>;
  launchOrFocus(): Promise<void>;
  playPause(): Promise<void>;
  nextTrack(): Promise<void>;
  setVolume(volume: number): Promise<void>;
}
```

### Paso 3 — Caso de uso / Módulo (`apps/pc-server/src/application/modules/spotify`)
Crea `SpotifyModule.ts` implementando `DeckModulePort`:
```ts
import {
  INITIAL_SPOTIFY_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type SpotifyState,
} from '@artag/contracts';
import type {
  DeckModulePort,
  StateChangeCallback,
} from '../../../domain/ports/out/DeckModulePort.js';
import type { SpotifyPort } from '../../../domain/ports/out/SpotifyPort.js';

export class SpotifyModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'spotify',
    name: 'Spotify',
    subtitle: 'Música, playlists y volumen',
    icon: 'spotify',
    accentColor: '#1db954',
    category: 'media',
    capabilities: ['play_pause', 'next', 'volume'],
    available: true,
  };

  private state: SpotifyState = { ...INITIAL_SPOTIFY_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly spotify: SpotifyPort) {}

  async onOpen(): Promise<ActionResult> {
    await this.spotify.launchOrFocus();
    await this.refresh();
    this.ensurePolling();
    return { ok: true, message: 'Spotify listo' };
  }

  async executeAction(action: string, payload?: Record<string, unknown>): Promise<ActionResult> {
    switch (action) {
      case 'play_pause':
        await this.spotify.playPause();
        break;
      case 'next':
        await this.spotify.nextTrack();
        break;
      case 'set_volume':
        await this.spotify.setVolume(Number(payload?.volume ?? 100));
        break;
      case 'refresh':
        break;
      default:
        return { ok: false, error: `Acción desconocida: ${action}` };
    }
    await this.refresh();
    return { ok: true };
  }

  getState(): SpotifyState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.refresh();
    }, 3000);
  }

  private async refresh(): Promise<void> {
    const next = await this.spotify.getSnapshot();
    this.state = next;
    for (const l of this.listeners) l(this.state);
  }
}
```

### Paso 4 — Adaptador de Infraestructura (`apps/pc-server/src/infrastructure/adapters/out/spotify`)
Crea `LocalSpotifyAdapter.ts` implementando `SpotifyPort` (con `isInstalled()` verificando rutas reales sin nada hardcoded a un solo usuario; usa `process.env.APPDATA` / `LOCALAPPDATA` / registro).

### Paso 5 — Inyección en `bootstrap.ts` + Test Unitario
1. En `apps/pc-server/src/bootstrap.ts`:
   ```ts
   const spotifyAdapter = new LocalSpotifyAdapter();
   let spotifyModule: SpotifyModule | null = null;
   if (spotifyAdapter.isInstalled()) {
     spotifyModule = new SpotifyModule(spotifyAdapter);
     modules.push(spotifyModule);
   }
   // Y en stop(): spotifyModule?.dispose();
   ```
2. Crea `apps/pc-server/tests/SpotifyModule.test.ts` usando `node:test` y `node:assert/strict` con un mock de `SpotifyPort`.

### Paso 6 — Estado e Icono en la App (`apps/tablet-app`)
1. Agrega el SVG en `apps/tablet-app/src/ui/icons.ts` (y regístralo en `getModuleIcon(name)`).
2. En `apps/tablet-app/src/application/AppStore.ts`:
   - Añade `spotify: { ...INITIAL_SPOTIFY_STATE }` en `moduleStates` (tanto en el constructor como en el handler `msg.type === 'hello'`).
   - Añade `getSpotifyState(): SpotifyState`.
3. En `apps/tablet-app/src/ui/views/HomeView.ts`:
   - Añade un `else if (mod.id === 'spotify')` para mostrar un `liveBadge` en la tarjeta principal (ej. canción actual).

### Paso 7 — Vista del Módulo y Enrutamiento (`apps/tablet-app/src/ui/views/modules`)
1. Crea `apps/tablet-app/src/ui/views/modules/SpotifyView.ts` con patrón `mount(container, store)` + `update(store)` (no reconstruyas inputs enfocados en `update()` para no perder el cursor ni el `scrollTop` en cada tick de telemetría).
2. En `apps/tablet-app/src/main.ts`, instancia `const spotifyView = new SpotifyViewController();` y agrega la rama `else if (s.activeView === 'spotify')` en `render()`.

### Paso 8 — Diseño Responsivo Obligatorio (`apps/tablet-app/src/ui/styles/main.css`)
Toda vista nueva **debe** verse bien en los 3 formatos soportados:
1. **Tablet Horizontal (base):** `1280×800` (layout amplio de 2 columnas sin desbordes).
2. **Móvil Vertical:** `@media (max-width: 820px)` y `@media (max-width: 560px)` (columnas apiladas con scroll limpio, botones táctiles cómodos).
3. **Móvil Horizontal:** `@media (max-height: 500px) and (orientation: landscape)` (cabeceras compactas, tarjetas reducidas y `min-height: 0` en contenedores flex/grid para que el scroll nunca rebote).

---

## 5. Topología Actual de Equipos, Tailscale y Proxmox WoL

> **⚠️ Regla de Seguridad:** **NUNCA** guardes tokens reales (Proxmox API secret, Bearer token de WoL ni tokens de vinculación) dentro del código fuente ni en commits de Git.

### Red Tailscale (`scristxyz@gmail.com`) y LAN (`192.168.80.0/24`)
| Equipo | Rol | IP LAN Casa | IP Tailscale | Notas técnicas |
|---|---|---|---|---|
| **`chris`** | PC Principal (desarrollo actual) | `192.168.80.11:3030` | `100.71.105.6:3030` | Servidor `v2.2.0` en `shell:startup` + Sunshine + ViGEmBus |
| **`artagdev`** (`PC Gamer`) | PC Escritorio con cable Ethernet | `192.168.80.24:3030` | `100.84.205.88:3030` | MAC Ethernet WoL: `9C:6B:00:46:B1:BC` (probado encendiendo desde otra red) |
| **`vakaloka-wol`** | Proxmox VE (`vakaloka`) → **VM `104 (ubuntu)`** | `192.168.80.27:3031` | `100.83.150.114:3031` | Puente Wake-on-LAN 24/7 (`artag-wol-relay.service` en Capa 2 `ens18`) |
| **`a10-31p`** | Tablet Acer A10 (Android 15) | `192.168.80.30` (ADB `:5555`) | `100.88.133.45` | Whitelist batería Doze aplicada para Tailscale + Artag Stream Deck |
| **`redmi-note-13-5g`** | Celular personal Redmi Note 13 | `192.168.80.16` (ADB `:5555`) | `100.117.255.107` | Whitelist batería Doze aplicada para Tailscale + Artag Stream Deck |

### Dónde viven las credenciales locales (fuera de Git)
- **Tokens de dispositivos vinculados al PC Server:** `%APPDATA%\ArtagStreamDeck\auth.json` (solo almacena hashes SHA-256 de tokens de 256 bits, jamás tokens en texto plano).
- **Generador de código de 6 dígitos en PC:** `c:\Users\scris\OneDrive\Escritorio\Generar_Codigo_StreamDeck.cmd` (o `scripts\Nuevo-Codigo-Emparejamiento.cmd` / `POST http://127.0.0.1:3030/api/pair/code`).
- **Puente Wake-on-LAN en Proxmox VM `104`:**
  - Código del servicio: `/opt/artag-wol-relay/server.mjs`
  - Servicio systemd: `/etc/systemd/system/artag-wol-relay.service` (`enabled`, puerto `3031`)
  - Token Bearer del puente: `/opt/artag-wol-relay/token.txt` dentro de la VM `104` y guardado en `localStorage['artag_wol_relay_v1']` de la tablet y el celular.
  - Endpoints del puente: `GET /api/ping` (público), `POST /api/wol` (`{ mac }`, Bearer auth), `GET /api/arp` (vecinos LAN `ens18`, Bearer auth), `GET /api/check?ip=...` (Bearer auth).
- **Credenciales API Proxmox (`https://proxmox.artagdev.com.co`):** `C:\Users\scris\.gemini\antigravity\scratch\proxmox-mcp\.env` (acceso a QEMU Guest Agent de VM `104` en nodo `vakaloka`).

---

## 6. Comandos de Desarrollo, Build, Tests y Despliegue Android

> **Nota de entorno Windows:** La terminal integrada usa **Windows PowerShell 5.1**. **No uses `&&` ni `||`**; encadena comandos con `;` y verifica `$LASTEXITCODE`.

### 1. Compilar todo el monorepo y correr tests unitarios
```powershell
npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm test
```

### 2. Sincronizar Capacitor y compilar APK Android (`app-debug.apk`)
```powershell
npm run android:sync
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
Set-Location 'apps\tablet-app\android'
.\gradlew.bat assembleDebug
```
El APK queda en: `apps\tablet-app\android\app\build\outputs\apk\debug\app-debug.apk`.

### 3. Instalar APK por Wi-Fi / Tailscale en Celular y Tablet
*(Usa siempre `--no-streaming` con `adb install -r` para evitar bloqueos por ADB inalámbrico)*:
```powershell
$adb = 'C:\Users\scris\AppData\Local\Android\Sdk\platform-tools\adb.exe'
$apk = 'apps\tablet-app\android\app\build\outputs\apk\debug\app-debug.apk'
foreach ($d in @('192.168.80.16:5555', '192.168.80.30:5555')) {
  & $adb connect $d
  & $adb -s $d shell am force-stop com.artag.streamdeck
  & $adb -s $d install -r --no-streaming $apk
  & $adb -s $d shell am start -n com.artag.streamdeck/.MainActivity
}
```

### 4. Reiniciar el servidor PC instalado tras cambios en `apps/pc-server`
Si el PC está corriendo la copia instalada en `%LOCALAPPDATA%\ArtagStreamDeck` (vía `run-server.cmd` con bucle auto-restart cada 5s), primero sube a `origin main` y actualiza la instalación o mata el proceso `node.exe` de `pc-server` para que `run-server.cmd` lo levante de nuevo automáticamente:
```powershell
irm https://raw.githubusercontent.com/Artag-Chris/Artag-Stream-Deck/main/scripts/install-pc.ps1 | iex
```
