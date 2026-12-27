# Plan: Módulo Reloj StandBy + Cámara bajo demanda

## Objetivo
Darle segunda vida a un celular Android viejo/dedicado usándolo como **reloj de escritorio / mesa de noche con wallpapers**, **luz ambiental / mini barra RGB** y **cámara bajo demanda** (ver en vivo, foto o grabación corta), todo configurable en vivo desde Artag Stream Deck con **ahorro de energía real**, **cuidado de pantalla** y **protección de batería (límite 80%)**.

---

## Principios de diseño
1. **Energía, pantalla y batería primero:**
   - Cámara **apagada por defecto** (se enciende solo bajo demanda y se corta automáticamente por inactividad, batería baja o sobrecalentamiento).
   - Modo **OLED-safe**: fondo negro puro, brillo mínimo nocturno y *pixel shift* (desplazamiento sutil del reloj cada minuto para evitar *burn-in*).
   - Si el celular es LCD, atenuación agresiva de brillo + apagado opcional en horario de sueño (despertable con toque o desde el Deck).
   - **Protección de batería (límite 80% para evitar que se infle):**
     - Activar el límite nativo del fabricante en el celular si existe (ej. *Proteger batería* 80–85% en Samsung/Pixel/Xiaomi/Motorola).
     - Como respaldo (o si el equipo no trae esa opción), monitorear nivel y temperatura desde la app y disparar **alerta en el Deck al llegar al 80% / ≥ 40–42 °C** (ideal para combinar con un enchufe inteligente o desconectar).
2. **Modular y escalable (sin god files):**
   - Contratos en `packages/contracts/src/modules/standby.ts`.
   - Servidor PC: módulo ligero `StandbyModule` que persiste config en JSON seguro y coordina eventos WebSocket entre el **celular reloj** y el **dispositivo controlador** (tablet/cel/PC).
   - App cliente: dos modos claros sobre la misma base:
     - **Modo Control** (en el Deck): elegir dispositivo reloj, cambiar wallpaper, estilo de reloj, brillo, horario nocturno y activar cámara.
     - **Modo Pantalla / Kiosco** (en el celular dedicado): vista fullscreen limpia sin controles invasivos.
   - Integración opcional con el módulo existente `cameras` para poder ver ese celular como una fuente más dentro de **Cámaras**.
3. **Seguridad:**
   - Acciones de cámara (`camera_start`, `camera_snapshot`, `camera_record`) protegidas por rol (`control`/`admin`, nunca `viewer`).
   - Indicador visual sutil en pantalla cuando la cámara está activa (privacidad).
   - Límite de tamaño de payload para snapshots/wallpapers subidos.

---

## Fases de implementación

### Fase 1 — MVP Reloj StandBy y Configuración Remota — ✅ Base implementada (`f199eb7`)
**Ya creado y compilado (95/95 tests OK, pendiente de prueba física con celular dedicado):**
- `packages/contracts/src/modules/standby.ts` (`clock`/`wallpaper`/`ambient`, `minimal`/`flip`/`analog`, presets RGB, brillo, modo noche, *pixel shift*, alerta batería 80%, telemetría)
- `apps/pc-server/src/domain/ports/out/StandbyConfigPort.ts`
- `apps/pc-server/src/infrastructure/adapters/out/standby/LocalStandbyConfigAdapter.ts` (persiste en `%APPDATA%\ArtagStreamDeck\standby.json` con `secureFile.ts`)
- `apps/pc-server/src/application/modules/standby/StandbyModule.ts` (sincronización remota en vivo por WebSocket, alertas automáticas ≥ 80% cargando y ≥ 42 °C)
- `apps/pc-server/src/bootstrap.ts` + `authPolicy.ts` (`refresh` para `viewer`, cambios para `control`)
- `apps/tablet-app/src/ui/views/modules/StandbyView.ts` + `StandbyClockScreen.ts` + `apps/tablet-app/src/ui/styles/standby.css` (modo kiosco fullscreen, doble toque para salir, pulsos de alerta de prueba)
- `apps/pc-server/tests/standby-module.test.ts`

**Pendiente dentro de Fase 1:**
- Conectar `StandbyModule.trigger_alert_pulse` automáticamente a eventos de `agents`, `cameras`, `obs` y `steam` (en `bootstrap.ts`).
- Prueba física de luz RGB / wallpaper remoto entre dos dispositivos reales.

**Funcionalidades:**
- Estilos de reloj: minimalista digital, *Flip*, analógico simple y modo compacto con clima/batería/CPU del PC opcional.
- Wallpapers configurables desde el Deck: negro OLED, gradientes suaves, galería de imágenes locales o URL.
- **Modo Luz Ambiental / Mini Barra RGB:**
  - Selector de color sólido y *presets* (`Cálida`, `Cyber`, `Roja noche`, `Arcoíris suave`).
  - Efectos suaves (respiración / degradado lento) + control de brillo y **temporizador de apagado automático** (para no dejar la pantalla al 100% toda la noche).
  - Reacción opcional a **alertas del Deck** (ej. pulso verde al terminar un agente, amarillo si espera aprobación, azul en modo juego).
- *Pixel shift* cada 60s + modo noche programable (ej. `23:00–07:00`).
- Despertar pantalla al tocar o al enviar comando `wake` desde el Deck.

**Criterio de listo:**
- Cambiar tema, wallpaper o brillo desde la tablet/PC y verlo reflejado en tiempo real en el celular reloj.

---

### Fase 2 — Cámara bajo demanda (MVP WebView)
**Archivos propuestos:**
- `apps/tablet-app/src/application/standby/StandbyCameraController.ts` (control `getUserMedia`, cambio frontal/trasera, snapshot JPEG, auto-apagado por timeout)
- Extender `StandbyModule.ts` para enrutar comandos y snapshots entre reloj y controlador.

**Funcionalidades:**
- Encender / apagar cámara remotamente desde el Deck (`camera_start` / `camera_stop`).
- Elegir lente (`user` frontal / `environment` trasera).
- Tomar foto instantánea (`camera_snapshot`) y mostrarla en el Deck.
- Vista previa ligera por snapshots periódicos (bajo consumo de red/CPU) o stream.
- **Auto-apagado** tras X minutos sin visualización (ej. 5 min) para cuidar batería y temperatura.

**Criterio de listo:**
- Desde otro dispositivo poder activar la cámara del reloj, tomar una foto, ver qué hay y apagarla, confirmando que vuelve al modo ahorro.

---

### Fase 3 — Android Nativo, Energía y Enlace con `Cámaras`
**Funcionalidades:**
- Bridge nativo en `MainActivity` / Java plugin:
  - Control real de brillo de ventana (`WindowManager.LayoutParams.screenBrightness`).
  - *Keep screen on* / *immersive fullscreen* real (ocultar barra de estado y navegación).
  - Lectura de **batería y temperatura** del celular reloj:
    - Alerta en el Deck al superar **80%** si está cargando sin límite nativo (recordatorio anti-hinchamiento / futuro gatillo para enchufe inteligente).
    - Corte automático de cámara y reducción de brillo de la luz ambiental si la temperatura sube (ej. > 42 °C).
- Grabación de clips cortos (`MediaRecorder` / `CameraX`) guardados localmente o enviados al PC/Share Hub.
- Opción de registrar el celular reloj como una fuente más dentro de `CamerasModule` / `CamerasView`.
- **Plan B recomendado:** Si el uso de cámara requiere estabilidad 24/7 o foco/exposición avanzada, migrar la captura de `getUserMedia` a `CameraX` nativo.

**Criterio de listo:**
- El celular opera toda la noche sin calentarse, con brillo real atenuado, alerta de batería al 80% y cámara lista bajo demanda.

---

## Decisiones pendientes antes de empezar
- ¿El celular dedicado tiene pantalla **OLED/AMOLED** o **LCD**?
- ¿El celular soporta límite nativo de carga al **80–85%** o usará alerta/enchufe inteligente?
- ¿La vista en vivo de la cámara vivirá solo en `StandbyView` o también aparecerá en `CamerasView`?
