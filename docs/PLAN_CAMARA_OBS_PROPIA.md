# Plan: Cámara Inalámbrica Propia para OBS (sin marca de agua)

## Estado actual
- **Fase 1 y 1.5 ✅ COMPLETADAS (`main @ 29edba1`)**
  - Streaming multi-cámara WebView JPEG por WebSocket hacia `ObsCamRelay`.
  - Registro persistente multi-cámara en **Cámaras & Sensor → Cámaras Remotas (OBS)** (`register_remote_node`, `set_remote_node`, `rename_remote_node`, `delete_remote_node`, protección térmica `>= 44 °C`).
  - URLs independientes por cámara para OBS (`/api/obs-cam/<camId>/view` y `/stream.mjpg`).
  - Panel web rápido en PC (`/api/obs-cam`) y botones de copiar en 1 clic.
  - Probado con **3 cámaras simultáneas**: `Celular Redmi t8`, `Tablet Acer` y `Proxmox (go2rtc)`.

---

## Fase 2 — Captura Nativa Android (`CameraX` + `MediaCodec` H.264) + Director Multi-Cámara

### Paso 2.1 — Base nativa H.264 (en progreso)
- Agregar **AndroidX `CameraX 1.3.4`** (`camera-core`, `camera-camera2`, `camera-lifecycle`) en `apps/tablet-app/android/app/build.gradle` (`compileSdk 34`, `minSdk 24`).
- Implementar `NativeObsCamBridge.java` + `H264HardwareEncoder.java`:
  - Captura nativa con `CameraX` (`Preview` / `Surface` directo al encoder `MediaCodec` `video/avc` — **zero-copy GPU → encoder**, sin pasar por WebView ni CPU JPEG).
  - Salida objetivo: **`1080p @ 30 fps`** y **`4K @ 24/30 fps`** (`4–12 Mbps` en 1080p, ~1/10 del ancho de banda actual).
  - Método `getCapabilities()` para que cada dispositivo reporte resoluciones y codecs H.264 soportados por hardware.

### Paso 2.2 — `ObsCamService` (Foreground Service) + Controles de Estudio
- Servicio en primer plano en Android para encender, apagar y transmitir **con la pantalla apagada o la app en segundo plano**.
- Controles nativos desde el Deck:
  - Enfoque (AF/MF), exposición (AE/ISO), zoom, linterna/flash, espejo.
  - Modo opcional **USB (`adb forward`)** para latencia casi cero y carga continua.
- Transporte H.264 directo hacia el PC (`pc-server` o `go2rtc` local/Proxmox) para que OBS lo abra con **Media Source** nativo (latencia baja, hardware decoding).

### Paso 2.3 — **Director de Cámaras** Unificado (Android + Proxmox)
- Reemplazar la página simple `/api/obs-cam/` por un panel unificado dentro del Deck / web PC:
  - Un solo registro **`CameraSource`** para **nodos Android + cámaras Proxmox/go2rtc**.
  - Mosaico multiview en vivo + roles (`A-Cam`, `B-Cam`, `Overhead`).
  - **Tally Light automático** conectado a `ObsModule` (rojo = al aire, ámbar = grabando, verde = lista).
  - **Presets de grabación** con 1 toque (ej. *“Grabación YouTube”*: enciende `A-Cam` + `B-Cam`, ajusta resolución/brillo y cambia escena en OBS).
