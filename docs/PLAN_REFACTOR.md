# Plan de Refactorizacion de God Files

Plan incremental y de bajo riesgo para dividir los archivos mas grandes sin romper contratos, UI ni pruebas existentes. Cada paso deja `npm run build` y `npm test` en verde antes de pasar al siguiente.

---

## Estado actual (actualizado)

### 1. `AppStore.ts` (de ~1,676 a ~1,068 lineas) — avanzado
Separado en `apps/tablet-app/src/application/store/`:
- `types.ts`, `urlUtils.ts`, `storage.ts`, `alertsCoordinator.ts`, `audioAlert.ts`, `defaultModules.ts`, `deviceCommands.ts`, `promptOutbox.ts`, `relayCoordinator.ts`, `profileActions.ts`.
- Pendiente opcional: extraer `moduleOrder.ts` y `agentActions.ts` si sigue creciendo.

### 2. `SystemView.ts` — completado
Separado en `apps/tablet-app/src/ui/views/modules/system/`:
- `ControlsTab.ts`, `HardwareTab.ts`, `ScreenshotsTab.ts`, `FilesTab.ts`, `RemoteDesktopTab.ts`.

### 3. `LocalModsAdapter.ts` — completado
Separado en `apps/pc-server/src/infrastructure/adapters/out/mods/`:
- `gameBananaClient.ts`, `modDownload.ts`, `modArchive.ts`, `modUtils.ts`.

### 4. `LocalOpenCodeAdapter.ts` (de ~1,503 a 816 lineas) y `HarnessModule.ts` (de ~1,354 a 945 lineas) — avanzado
En `apps/pc-server/src/infrastructure/adapters/out/opencode/`:
- `openCodeDiscovery.ts`, `openCodeMappers.ts`, `openCodeSse.ts`, `openCodeUtils.ts`, `openCodeModels.ts`, `openCodeRequests.ts`.
En `apps/pc-server/src/application/modules/agents/`:
- `harnessAlerts.ts`, `harnessState.ts`, `harnessUtils.ts`, `promptQueue.ts`, `harnessRequestActions.ts`.

### 5. Siguientes candidatos (~700–800 lineas)
- `apps/tablet-app/src/ui/views/modules/AgentsView.ts` (788)
- `apps/tablet-app/src/ui/views/modules/ShareView.ts` (780)
- `apps/tablet-app/src/ui/components/ModsModal.ts` (775)
- `apps/tablet-app/src/ui/views/modules/DevicesView.ts` (748)
- `apps/pc-server/src/application/modules/devices/DevicesModule.ts` (702)

---

## Reglas de seguridad para cada refactor
1. Mantener siempre la misma firma publica en la fachada principal para no tocar llamadores innecesarios.
2. Un solo archivo o modulo por commit.
3. No mezclar refactors estructurales con cambios de comportamiento.
4. Ejecutar `npm run build` y `npm test` al cerrar cada paso.
