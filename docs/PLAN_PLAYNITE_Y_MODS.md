# Plan de Implementacion: Modulo Playnite + Mods para Juegos No Instalados

**Fecha:** 2026-12-25
**Objetivo:** Dejar listo el plan tecnico exacto para ejecutarlo manana sin friccion, respetando la arquitectura hexagonal del monorepo y el hub unificado **Juegos** (`GamesView.ts`).

---

## 1. Hallazgos del entorno local (verificado)

- **Playnite instalado:**
  - Datos/biblioteca: `%APPDATA%\Playnite\library\` (`games.db` 2.4 MB, `platforms.db`, `sources.db`, `files/` con portadas).
  - Ejecutables: `%LOCALAPPDATA%\Playnite\Playnite.DesktopApp.exe`, `Playnite.FullscreenApp.exe`, `Toolbox.exe`.
  - Nota tecnica: `games.db` usa **LiteDB**; mientras Playnite esta abierto puede bloquear el archivo si se intenta abrir sin modo compartido.
- **Infraestructura de Mods existente (reutilizable 100%):**
  - `apps/pc-server/src/application/services/GameModsService.ts`
  - `apps/pc-server/src/application/services/ModuleModsCoordinator.ts`
  - `apps/pc-server/src/infrastructure/adapters/out/mods/LocalModsAdapter.ts`
  - `apps/tablet-app/src/ui/components/ModsModal.ts`
- **Hub unificado Juegos existente:**
  - `apps/tablet-app/src/ui/views/modules/GamesView.ts` (registro `GAME_PLATFORMS`, selector estilo **Agentes IA**).

---

## 2. Fase 1 — Expandir Mods para juegos no instalados (solo-vista)

**Meta:** Poder pulsar **Mods** en cualquier juego (instalado o **no instalado**) en Steam, Recomp y Playnite para explorar mods de GameBanana antes de instalarlo.

### Cambios
1. **Servidor (`ModuleModsCoordinator.ts` / `GameModsService.ts`):**
   - Permitir `search_mods` aunque el juego no tenga `installDir` (solo exige `gameName` / `gameId`).
   - Devolver `canInstall: boolean` (true solo cuando `isInstalled && installDir`).
   - En `install_mods` / `uninstall_mod`: seguir exigiendo `installDir` valido y devolver error claro si no esta instalado (`"Instala el juego para aplicar mods"`).
2. **Cliente (`ModsModal.ts` + `mods.css`):**
   - Agregar bandera `canInstall: boolean` (default `true`).
   - Cuando `canInstall === false`:
     - Mostrar aviso superior discreto: *"Vista previa — instala el juego para poder aplicar mods."*
     - Ocultar o deshabilitar botones **Instalar** / **Desinstalar** (manteniendo **Buscar**, **Ver detalles** y **Abrir en navegador**).
3. **Vistas (`SteamView.ts`, `RecompView.ts`, y nueva `PlayniteView.ts`):**
   - Habilitar el boton **Mods** tambien en juegos no instalados (pasando `canInstall: Boolean(game.installed)`).
4. **Tests:**
   - Nuevo caso en `apps/pc-server/tests/` verificando que `search_mods` funciona sin `installDir` y que `install_mods` se rechaza de forma segura cuando el juego no esta instalado.

---

## 3. Fase 2 — Contrato y Puerto Hexagonal de Playnite

1. **Contrato (`packages/contracts/src/modules/playnite.ts`):**
   - `PlayniteGame`: `id`, `name`, `source` (Steam/Epic/GOG/etc.), `platform`, `installed`, `installDir`, `playtimeMinutes`, `coverUrl`, `running`, `installedModsCount`.
   - `PlayniteState`: `installed`, `running`, `mode` (`'desktop' | 'fullscreen'`), `sources`, `games`, `runningGames`, `activeSourceFilter`, `mods` (estado compatible con `ModsModal`).
   - Acciones: `refresh_library`, `launch_game`, `close_game`, `focus_desktop`, `focus_fullscreen`, `filter_source`, `search_mods`, `install_mods`, `uninstall_mod`.
   - Re-exportar en `packages/contracts/src/index.ts`.
2. **Puerto de salida (`apps/pc-server/src/domain/ports/out/PlaynitePort.ts`):**
   - `isInstalled(): boolean`
   - `getSnapshot(): Promise<PlayniteState>`
   - `launchGame(gameId: string): Promise<void>` (via `playnite://playnite/start/<gameId>`)
   - `openPlaynite(mode: 'desktop' | 'fullscreen'): Promise<void>`
   - `closeGame(gameId: string): Promise<void>`

---

## 4. Fase 3 — Adaptador Playnite en PC Server

### Estrategia recomendada para leer la biblioteca (sin corromper LiteDB)
1. **Extension ligera de exportacion en `%APPDATA%\Playnite\Extensions\ArtagDeckExport\`** (script PowerShell oficial de Playnite):
   - Al iniciar Playnite y al actualizar la biblioteca, exporta atomicamente a `%APPDATA%\ArtagStreamDeck\playnite-library.json`:
     - `Id`, `Name`, `Source.Name`, `Platforms`, `InstallDirectory`, `IsInstalled`, `Playtime`, `CoverImage` (ruta relativa en `library\files\`).
2. **Adaptador (`apps/pc-server/src/infrastructure/adapters/out/playnite/LocalPlayniteAdapter.ts`):**
   - Lee `playnite-library.json` (rapido, seguro, cero bloqueos con Playnite abierto).
   - Lanza juegos via URI `playnite://playnite/start/<id>` (funciona para Steam, Epic, GOG y emuladores sin logica especifica por tienda).
   - Lanza Playnite Desktop/Fullscreen usando `explorer.exe` (siguiendo la regla C-04 de no heredar privilegios elevados).
   - Expone portadas locales por endpoint autenticado `GET /api/playnite/cover/:id` (con validacion de path traversal).
3. **Modulo (`apps/pc-server/src/application/modules/playnite/PlayniteModule.ts`):**
   - Implementa `DeckModulePort` + reutiliza `ModuleModsCoordinator` y `LocalModsAdapter`.
   - Se registra en `apps/pc-server/src/bootstrap.ts` solo si `playniteAdapter.isInstalled()`.

---

## 5. Fase 4 — UI e Integracion en Hub `Juegos`

1. **Nueva vista (`apps/tablet-app/src/ui/views/modules/PlayniteView.ts` + `playnite.css`):**
   - Barra superior: **Desktop**, **Fullscreen**, **Actualizar**.
   - Chips de filtro por tienda/origen (`Todas`, `Steam`, `Epic`, `GOG`, `Emuladores`, etc.) + chip `Solo instalados`.
   - Grid responsivo (misma estetica limpia de portadas con `aspect-ratio` real y single-scroll en movil vertical).
   - En cada tarjeta: **Jugar** (si esta instalado) + **Mods** (siempre activo; en modo solo-vista si no esta instalado).
2. **Hub `GamesView.ts`:**
   - Agregar entrada `'playnite'` en `GAME_PLATFORMS`.
   - Actualizar `HomeView.ts` para agrupar tambien `playnite` bajo el unico icono **Juegos** (`Steam, Recomp, Playnite y mas`).
3. **Roles (`authPolicy.ts`):**
   - `playnite:refresh_library` → `viewer`
   - `playnite:install_mods`, `playnite:uninstall_mod` → `admin`
   - Resto (`launch_game`, `focus_*`, `search_mods`) → `control`

---

## 6. Orden de ejecucion para manana

1. Fase 1: Mods solo-vista en juegos no instalados + test.
2. Fase 2 y 3: Contrato + Puerto + `LocalPlayniteAdapter` + script de exportacion + `PlayniteModule` + tests.
3. Fase 4: `PlayniteView.ts` + integracion en `GamesView.ts` / `HomeView.ts` + `authPolicy.ts`.
4. `npm run build` + `npm test` + reiniciar `ArtagStreamDeckServer` + compilar/instalar APK en tablet y celular.

> **Nota para iniciar manana:** solo di *"Ejecuta `docs/PLAN_PLAYNITE_Y_MODS.md`"* y arrancamos por la Fase 1.
