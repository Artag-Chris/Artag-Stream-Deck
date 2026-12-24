# Plan de Módulos y Mejoras — Artag Stream Deck

Documento vivo con la hoja de ruta de nuevos módulos y mejoras sobre los 9 módulos actuales (`youtube`, `steam`, `recomp`, `system`, `agents`, `cameras`, `macros`, `obs`, `share`).

---

## 1. Módulo `devices` — Periféricos, Bluetooth y Baterías (Multi-Equipo)

Evolución del concepto inicial de `bluetooth`: en lugar de limitarse al PC o solo a Bluetooth, cada equipo conectado (**PC Chris**, otros PCs, **Tablet Android**, móvil) reporta sus propios periféricos agrupados por equipo (`host`).

### Objetivo
Ver en un solo panel qué periféricos están conectados en **cada dispositivo**, por qué tipo de conexión y cuál es su nivel de batería actual, con alertas unificadas.

Ejemplo de vista:
- **PC Chris** (batería N/A o % si es laptop)
  - Mouse inalámbrico · `dongle 2.4 GHz` · `72%`
  - Teclado mecánico · `usb` · `conectado`
  - Bafle sala · `bluetooth` · `45%`
- **Tablet Acer Iconia** (`84% · descargando`)
  - Control Xbox · `bluetooth` · `30%`
  - Audífonos BT · `bluetooth` · `88%`

### Fuentes de datos por plataforma

#### Windows (`apps/pc-server`)
- **Bluetooth clásico y BLE:**
  - `Get-PnpDevice` / `Get-PnpDeviceProperty` leyendo `DEVPKEY_Device_BatteryPercentage` (`{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2`).
  - API WinRT (`Windows.Devices.Bluetooth.GenericAttributeProfile`) para leer el *Battery Service* (`0x180F` / característica `0x2A19`) en dispositivos BLE.
- **Periféricos sin Bluetooth (dongle 2.4 GHz / USB / cable):**
  - Inventario general vía PnP (`HIDClass`, `Mouse`, `Keyboard`, `MEDIA`, `XboxPeripherals`).
  - Lectura de batería HID / utilidades de fabricante cuando el dongle no la expone a Windows (ej. Logitech, Razer, Corsair, HyperX, Xbox Wireless Adapter).
  - Dispositivos por cable marcados como `wired` (sin batería aplicable).
- **Audio multi-bafle (alcance realista):**
  - Selector rápido de salida de audio del PC.
  - Sincronización nativa únicamente vía hardware compatible (TWS, PartyBoost, Party Connect, **LE Audio / Auracast**).
  - Sincronización por software como opción avanzada/experimental (mezclador virtual tipo VB-CABLE/VoiceMeeter + adaptadores BT dedicados y *delay* manual).
- **BLE *advertisements* legítimos (fase opcional):**
  - Escaneo de *beacons* o sensores BLE propios cercanos para disparar notificaciones o automatizaciones locales.
- **Inspección de dispositivos (acción `Inspeccionar`):**
  - Mostrar ficha técnica cuando un periférico no reporte batería directamente: `VID`/`PID`, fabricante, interfaces USB/HID y servicios Bluetooth GATT (`0x180F` batería, `0x180A` firmware/modelo).
  - Si el dispositivo expone **almacenamiento USB Mass Storage o MTP** (celulares, tablets o bafles con lector SD que monten memoria al conectarse por USB), mostrar acceso directo para abrirlo en el explorador de archivos del módulo `system`.
  - Si el dispositivo es Android con depuración USB activa, lectura opcional vía **ADB** (`dumpsys battery`, `dumpsys bluetooth_manager`).
  - Una vez identificados los bafles/periféricos concretos por `VID`/`PID` o interfaz, evaluar scripts dedicados (ej. sincronización de archivos en SD o consulta de estado por HID/Serial si el puerto USB tiene datos).

#### Android (`apps/tablet-app` — plugin Capacitor nativo)
- **Permisos necesarios en `AndroidManifest.xml`:**
  - `BLUETOOTH_CONNECT` (Android 12+) y `BLUETOOTH` (Android ≤ 11).
- **Bluetooth:**
  - `BluetoothAdapter.getBondedDevices()` + lectura de nivel de batería (`getBatteryLevel()` cuando esté disponible) y/o GATT Battery Service (`0x180F`).
- **Periféricos USB / Gamepads / Teclados / Ratones:**
  - `InputManager.getInputDeviceIds()` + `InputDevice.getBatteryState()` (Android 12+ / API 31+, ideal para controles Xbox y gamepads).
  - `UsbManager.getDeviceList()` para teclados/mouses/hubs USB OTG.
- **Batería del propio equipo:**
  - `BatteryManager` (porcentaje y estado de carga).

### Modelo de datos sugerido (`@artag/contracts`)
- `HostDevice`: `id`, `name`, `kind` (`pc` | `tablet` | `phone`), `batteryPercent`, `charging`, `online`, `updatedAt`, `peripherals[]`.
- `PeripheralDevice`: `id`, `hostId`, `name`, `category` (`audio` | `gamepad` | `mouse` | `keyboard` | `display` | `other`), `transport` (`bluetooth` | `ble` | `dongle_24g` | `usb` | `wired`), `connected`, `batteryPercent`, `batteryStatus` (`ok` | `low` | `critical` | `charging` | `unknown` | `not_applicable`), `source`.

### Alertas y notificaciones
- Umbrales configurables por periférico o global (ej. batería baja `< 20%`, crítica `< 10%`).
- Notificación al conectar/desconectar periféricos en cualquier equipo.
- Salida de alerta configurable: notificación/toast + vibración en la tablet, sonido o TTS opcional en el PC (a través de un bafle ya vinculado).

### Fases de implementación
1. **Fase 1 (PC):** Prueba de lectura de dispositivos BT y PnP/baterías en Windows; crear contrato `devices` y `DevicesModule` en `pc-server`. ✅
2. **Fase 2 (UI agrupada por equipo):** Vista `DevicesView` en `tablet-app` con tarjetas separadas por `host`, iconos por categoría/transporte, barras de batería, acordeones por equipo y separación Activos / No activos. ✅
3. **Fase 3 (Android nativo):** Plugin/puente en `tablet-app` (`ArtagNative`) para reportar la batería de la propia tablet + controles/audífonos/USB conectados al servidor (vía WebSocket). ✅
4. **Fase 4 (Handoff real entre equipos — `Pasar a PC` / `Pasar a Tablet`):**
   - **Realidad técnica:**
     - Los **audífonos/bafles BT clásicos (A2DP/HFP)** que ya están emparejados en ambos equipos **sí** aceptan desconectar en el origen y conectar en el destino automáticamente (cambio real con 1 toque).
     - En **controles Xbox por Bluetooth**, el control solo guarda 1 enlace BT activo (a diferencia de **Xbox Wireless Adapter + BT**, que cambia con doble toque en Sync). Por software sí podemos **desconectar el origen** e **intentar conectar el destino** sin abrir Ajustes manualmente.
   - **Arquitectura orquestada (`DevicesModule`):**
     1. Acciones reales `disconnect_device` y `connect_device` en **Windows** (`WindowsDevicesAdapter`) y en **Android** (`MainActivity.NativeBridge`, vía `BluetoothAdapter.getProfileProxy` / perfiles A2DP, HEADSET, HID_HOST).
     2. Acción `handoff_device` con estados reales: `Desconectando en origen...` → espera ~1.5 s → `Conectando en destino...` → verificación de cambio (`transferred` / `source_disconnected_only` / `failed`).
     3. Coincidencia por **dirección MAC Bluetooth** (prioridad) o nombre normalizado para saber si el dispositivo ya está emparejado en el destino.
     4. Fallback honesto: si un SO bloquea la conexión silenciosa, abrir directamente el panel Bluetooth del equipo destino.
5. **Fase 5 (Dongles 2.4 GHz + Alertas):** Soporte extra para dongles de marcas comunes, umbrales de batería baja y notificaciones unificadas/TTS.
6. **Fase 6 (Opcional):** Selector rápido de salida de audio, escaneo de *beacons* BLE propios y experimentación con audio multi-bafle.

---

## 2. Otros módulos propuestos

### `media` — Control multimedia universal
- Controlar cualquier reproductor activo en Windows (Spotify, YouTube, VLC, navegador) usando la API SMTC (System Media Transport Controls): portada, título, artista, play/pause, siguiente/anterior y volumen.

### `automations` — Reglas entre módulos
- Motor simple de *trigger → acción* conectando los módulos existentes:
  - `cameras` detecta movimiento → bajar volumen de `youtube`/`media` + enviar notificación/TTS.
  - `steam` lanza un juego → cambiar escena en `obs`.
  - `agents` termina una tarea → alerta sonora o en tablet.
  - `devices` detecta batería baja en control/mouse → notificación inmediata.

### `network` — Red y Wake-on-LAN
- Monitoreo de latencia/velocidad, estado de nodos en LAN/Tailscale y botones de Wake-on-LAN para encender otros equipos.

---

## 3. Mejoras a módulos existentes

- **`system`:** agregar **mezclador de volumen por aplicación** (Comet, Discord, juego, música) y selector rápido de salida/entrada de audio.
- **`macros`:** permitir que una macro encadene acciones de otros módulos (ej. *"Modo Gaming"* = abrir Steam + cambiar escena OBS + ajustar audio).
- **`cameras` / `agents` / `devices`:** unificar el canal de notificaciones (toast en tablet + sonido/TTS opcional en PC) para compartir configuración y silencio/No molestar.
