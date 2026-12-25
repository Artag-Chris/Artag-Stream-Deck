# Plan de Refactorizacion de God Files

Plan incremental y de bajo riesgo para dividir los archivos mas grandes sin romper contratos, UI ni pruebas existentes. Cada paso debe dejar `npm run build` y `npm test` en verde antes de pasar al siguiente.

---

## Orden de ejecucion recomendado

### 1. `AppStore.ts` (~1,676 lineas)
Riesgo: medio. Impacto: alto (toda la app cliente depende de el).

Separar en `apps/tablet-app/src/application/store/`:
- `types.ts`: `ServerProfile`, `WolRelayConfig`, `QueuedPrompt`, `ActiveAlert`, `AppState`, `ArtagNativeBridge`.
- `urlUtils.ts`: `normalizeServerAddress`, `resolveProfileAddress`, `buildHttpBaseUrl`, `normalizeMacAddress`, `buildWolRelayBaseUrl`.
- `storage.ts`: carga y guardado de perfiles, orden de modulos, outbox y configuracion WoL relay en `localStorage`.
- `alertsCoordinator.ts`: deduplicacion y disparo de notificaciones globales para `agents`, `steam`, `cameras` y `devices` (alerta 20% / 10%).
- `deviceCommands.ts`: lectura de `localHostId`, envio de `report_host` y ejecucion de `pendingCommands` via `ArtagNative`.
- `AppStore.ts`: fachada delgada que mantiene exactamente la misma API publica (sin cambiar imports de las vistas).

Verificacion: `npm run build:tablet`.

---

### 2. `SystemView.ts` (~1,386 lineas)
Riesgo: bajo. Impacto: alto (vista mas grande del frontend).

Separar en `apps/tablet-app/src/ui/views/modules/system/`:
- `ControlsTab.ts`: volumen maestro, microfono, energia, privacidad y accesos rapidos.
- `HardwareTab.ts`: specs, temperaturas CPU/GPU, discos y graficas del Gaming HUD.
- `ScreenshotsTab.ts`: captura, galeria y visor en pantalla completa.
- `FilesTab.ts`: explorador de archivos remoto (`fs_*`).
- `RemoteDesktopTab.ts`: vista en vivo del escritorio y entrada tactil/teclado.
- `SystemView.ts`: coordinador de pestanas y ciclo de vida (`mount`, `update`, `unmount`).

Verificacion: `npm run build:tablet`.

---

### 3. `LocalModsAdapter.ts` (~1,297 lineas)
Riesgo: bajo (ya tiene buena cobertura de tests en `apps/pc-server/tests/`).

Separar en `apps/pc-server/src/infrastructure/adapters/out/mods/`:
- `gameBananaClient.ts`: resolucion de juego exacto, aliases y consulta de feed/descarga.
- `modDownload.ts`: validacion de URLs/redirects HTTPS y descarga segura.
- `modArchive.ts`: extraccion ZIP segura (sin path traversal), deteccion de subcarpetas y backups/desinstalacion.
- `LocalModsAdapter.ts`: fachada que implementa `ModsPort`.

Verificacion: `npm run test` (todos los tests de mods deben seguir pasando sin modificarse).

---

### 4. `LocalOpenCodeAdapter.ts` (~1,503 lineas) y `HarnessModule.ts` (~1,354 lineas)
Riesgo: medio (ya tienen buena cobertura en `tests/`).

Para `LocalOpenCodeAdapter.ts` (`adapters/out/opencode/`):
- `openCodeClient.ts`: transporte HTTP/SSE y resolucion de credenciales.
- `openCodeMapper.ts`: normalizacion de mensajes (legacy/v2), permisos, formularios y eventos SSE.
- `LocalOpenCodeAdapter.ts`: implementacion de `AgentHarnessPort`.

Para `HarnessModule.ts` (`application/modules/agents/`):
- `promptQueue.ts`: cola FIFO y deduplicacion por `clientMsgId`.
- `alertQueue.ts`: cola de notificaciones de finalizacion y permisos pendientes.
- `HarnessModule.ts`: orquestacion del contrato `DeckModulePort`.

Verificacion: `npm run test` y `npm run build`.

---

## Reglas de seguridad para cada refactor
1. Mantener siempre la misma firma publica en la fachada principal para no tocar llamadores innecesarios.
2. Un solo archivo o modulo por commit.
3. No mezclar refactors estructurales con cambios de comportamiento.
4. Ejecutar `npm run build` y `npm test` al cerrar cada paso.
