# Plan: Cámara Inalámbrica Propia para OBS (sin marca de agua)

## Objetivo
Convertir cualquier celular/tablet Android (con buena cámara trasera o frontal) en una **cámara inalámbrica de alta calidad para OBS** integrada directamente en **Artag Stream Deck** — **sin marcas de agua, sin suscripciones y sin depender de Iriun/apps cerradas**.

> **Nota de enfoque:** no hace falta hacer ingeniería inversa a Iriun (software propietario). Con estándares abiertos (**WebRTC / RTSP / MJPEG sobre LAN Wi-Fi/USB**) y **CameraX** en Android logramos mejor control, **1080p**, cero marcas de agua e integración total con `ObsModule` y `StandbyModule`.

---

## Arquitectura (2 caminos complementarios)

### Camino A — Rápido para OBS (Browser Source / Media Source)
```text
Celular Android (App Artag Stream Deck)
   │  Stream local (MJPEG / WebRTC H.264 sobre LAN o USB tethering/adb forward)
   ▼
OBS Studio (Browser Source o Media Source → http://<IP_CEL>:<PUERTO>/...)
```
- **Ventajas:** cero driver virtual necesario en Windows; **funciona directo en OBS**.
- **Calidad:** `1080p @ 30/60 fps` con latencia baja en Wi‑Fi 5 GHz (o casi cero usando `adb forward` por USB!).
- **Extra:** control remoto desde otro celular/tablet (cambiar lente, linterna, enfoque, exposición, zoom, **Tally Light rojo** en pantalla cuando OBS graba/transmite).

### Camino B — Cámara Virtual en Windows (para OBS + Discord + Meet + Zoom) *(opcional)*
- Un receptor ligero en Windows que decodifica el stream y lo publica como **Virtual Camera** (o usar la **OBS Virtual Camera** integrada que ya trae OBS!).
- *Tip práctico:* si ya usas OBS, activar **"Start Virtual Camera"** en OBS te da la cámara en Discord/Meet/Zoom **sin instalar drivers raros**.

---

## Fases de implementación

### Fase 1 — Prototipo rápido (streaming local + prueba en OBS)
- Endpoint local en `pc-server` o en la app Android que sirva el stream / frames al puerto local de la LAN.
- En `tablet-app`, pantalla **Modo Cámara OBS** con:
  - Selección de lente (`trasera` / `frontal`).
  - Resolución (`720p` / `1080p`).
  - Indicador visual sutil (*Tally Light* conectado a `ObsModule`!).
  - **Sin marca de agua** y botón de bloqueo de pantalla/brillo mínimo para ahorrar batería.
- Agregar la fuente en OBS como **Browser Source / Media Source**.

### Fase 2 — Captura Nativa Android (`CameraX` + H.264)
- Reemplazar WebView por un plugin Java/Kotlin en `apps/tablet-app/android` usando **AndroidX CameraX**:
  - Mejor calidad, foco automático/manual, control de exposición y menor consumo/calor.
  - Servidor HTTP/RTSP/WebRTC embebido en el celular (solo accesible en LAN).
  - Soporte opcional de **USB (`adb forward tcp:...`)** para latencia ultra baja y carga continua (con alerta de batería **80%** y temperatura **≥ 42 °C**).

### Fase 3 — Integración completa con el Deck
- Control desde `ObsView` y `StandbyView`:
  - Activar/desactivar cámara remotamente.
  - Botón **Tomar foto HD** / **Grabar clip local** (se envía a PC / Share Hub).
  - Auto-Tally Light: rojo cuando OBS está grabando o en vivo.

---

## Requisitos antes de empezar
- Confirmar qué celular se usará como cámara principal y si se probará primero por **Wi‑Fi 5 GHz** o **USB**.
- Tener **OBS Studio** listo para agregar la fuente de prueba.
- *(Sobre `morluto/rea`: se puede dejar aparte; solo tendría sentido instalarlo si en el futuro se quisiera analizar algún binario/protocolo propietario sin alternativas abiertas.)*
