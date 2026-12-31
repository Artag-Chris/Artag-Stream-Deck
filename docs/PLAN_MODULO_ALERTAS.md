# Plan: Módulo `alerts` — Reglas y Notificaciones Extensibles

## Objetivo
Centralizar en un solo módulo extensible todas las notificaciones y reacciones del ecosistema **Artag Stream Deck** usando reglas simples **`Si ocurre EVENTO → ejecuta ACCIONES`**:

- **Color / Luz RGB** en el celular reloj (`StandbyModule`).
- **Sonido corto** configurable en el reloj / tablet / PC (`chime`, `double_beep`, `alert`, `soft_ping`, `none`).
- **Notificación / Toast** en Windows y/o Android.
- **Webhook local opcional** *(listo para controlar enchufes inteligentes **20%–80%**, luces WLED o Home Assistant sin tocar código)*.

---

## Arquitectura (modular y extensible, sin god files)

```text
Módulos origen (agents, cameras, obs, standby, devices, steam...)
         │  emitEvent(eventKey, payload)
         ▼
AlertsEngine / AlertsModule (apps/pc-server)
   ├── Carga reglas desde %APPDATA%\ArtagStreamDeck\alert-rules.json (secureFile.ts)
   ├── Evalúa reglas activas + cooldown anti-spam por evento
   └── Ejecuta acciones en adaptadores desacoplados:
         ├── standby.trigger_alert_pulse (color, label, durationMs)
         ├── sound event vía WebSocket (WebAudio en cliente / reloj)
         ├── windows/android notification
         └── webhook local HTTP (solo allowlist LAN / loopback, con authPolicy admin)
```

### Principios clave
1. **Registro de eventos desacoplado:** cualquier módulo nuevo puede emitir un `eventKey` (ej. `mi_modulo:evento`) y el motor lo soporta sin reescribir el módulo `alerts`.
2. **Cooldown por regla:** evita que una cámara o una batería oscilando en 80% dispare 50 sonidos seguidos.
3. **Horario silencioso (*Quiet Hours*):** permite que de noche (ej. `23:00–07:00`) se muestre solo el **pulso visual suave** sin ruido.
4. **Seguridad:**
   - Leer reglas: `viewer`.
   - Editar/probar reglas sin webhook: `control`.
   - Configurar webhooks locales: `admin` + validación contra `urlSecurity.ts`.

---

## Catálogo inicial de eventos

| `eventKey` | Origen | Acción sugerida por defecto |
| --- | --- | --- |
| `agents:done` | `HarnessModule` | Pulso verde `#22c55e` + `chime` |
| `agents:failed` | `HarnessModule` | Pulso rojo `#ef4444` + `double_beep` |
| `agents:pending` | `HarnessModule` | Pulso amarillo `#eab308` + `soft_ping` |
| `cameras:motion` | `CamerasModule` | Flash rojo `#ef4444` + `alert` + notif |
| `obs:live` | `ObsModule` | Borde rojo fijo `#ef4444` |
| `obs:recording` | `ObsModule` | Pulso ámbar `#f59e0b` |
| `standby:battery_high` | `StandbyModule` (`>= 80%`) | Pulso naranja `#f97316` + `soft_ping` *(+ webhook apagar enchufe)* |
| `standby:battery_low` | `StandbyModule` (`<= 20%`) | Pulso cian `#06b6d4` + `double_beep` *(+ webhook prender enchufe)* |
| `standby:overheat` | `StandbyModule` (`>= 42°C`) | Pulso rojo `#ef4444` + `alert` |
| `devices:battery_low` | `DevicesModule` (`<= 20%`) | Pulso amarillo `#eab308` + toast |

---

## Fases de implementación

### Fase 1 — Motor de reglas y persistencia (`pc-server`)
- Contratos en `packages/contracts/src/modules/alerts.ts`.
- `LocalAlertsStore.ts` (`alert-rules.json` con `secureFile.ts`).
- `AlertsModule.ts` con reglas por defecto, `toggle_rule`, `upsert_rule`, `delete_rule`, `test_rule`, `set_quiet_hours`, cooldown y log reciente de disparos.
- Migrar el bridge actual `agents → standby` de `bootstrap.ts` para que pase por `AlertsModule`.
- Tests unitarios en `apps/pc-server/tests/alerts-module.test.ts`.

### Fase 2 — UI en `tablet-app` + sonidos WebAudio
- `AlertsView.ts` (lista de reglas, switch ON/OFF, selector de color, sonido, duración, cooldown y botón **`Probar`**).
- Pequeño reproductor WebAudio en `tablet-app` / `StandbyClockScreen` (sin archivos MP3 pesados, funciona offline).

### Fase 3 — Integración completa y automatización de energía
- Conectar eventos de `cameras`, `obs`, `standby` (20% / 80% / temperatura) y `devices`.
- Agregar acción `webhook` (solo LAN/Home Assistant/Tapo/Shelly) para cortar/encender el enchufe inteligente del **Redmi Note 8T** automáticamente entre **20% y 80%**.
