# Plan: Módulo Reloj StandBy + Cámara bajo demanda

## Objetivo
Darle segunda vida a un celular Android viejo/dedicado usándolo como **reloj de escritorio / mesa de noche con wallpapers** configurables en vivo desde Artag Stream Deck, con **ahorro de energía real** y **cámara bajo demanda** (ver en vivo, foto o grabación corta) sin mantener la cámara encendida 24/7.

---

## Principios de diseño
1. **Energía y cuidado de pantalla primero:**
   - Cámara **apagada por defecto** (se enciende solo bajo demanda y se corta automáticamente por inactividad, batería baja o sobrecalentamiento).
   - Modo **OLED-safe**: fondo negro puro, brillo mínimo nocturno y *pixel shift* (desplazamiento sutil del reloj cada minuto para evitar *burn-in*).
   - Si el celular es LCD, atenuación agresiva de brillo + apagado opcional en horario de sueño (despertable con toque o desde el Deck).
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

### Fase 1 — MVP Reloj StandBy y Configuración Remota
**Archivos propuestos:**
- `packages/contracts/src/modules/standby.ts` (tipos: `StandbyTheme`, `StandbyWallpaper`, `StandbyDeviceConfig`, `StandbyState`, acciones)
- `apps/pc-server/src/application/modules/standby/StandbyModule.ts`
- `apps/pc-server/src/infrastructure/adapters/out/standby/LocalStandbyConfigAdapter.ts` (reutilizar `secureFile.ts`)
- `apps/pc-server/src/bootstrap.ts` + `authPolicy.ts` (registrar módulo y roles)
- `apps/tablet-app/src/ui/views/modules/StandbyView.ts` (panel de control + acceso a "Usar este equipo como reloj")
- `apps/tablet-app/src/ui/views/modules/StandbyClockScreen.ts` (vista fullscreen kiosco)
- `apps/tablet-app/src/ui/styles/standby.css` (CSS responsive con `dvh`, `dvw`, `clamp()`)

**Funcionalidades:**
- Estilos de reloj: minimalista digital, *Flip*, analógico simple y modo compacto con clima/batería/CPU del PC opcional.
- Wallpapers configurables desde el Deck: negro OLED, gradientes suaves, galería de imágenes locales o URL.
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
  - Lectura de **batería y temperatura** del celular reloj (corte automático de cámara si sube de temperatura, ej. > 42 °C).
- Grabación de clips cortos (`MediaRecorder` / `CameraX`) guardados localmente o enviados al PC/Share Hub.
- Opción de registrar el celular reloj como una fuente más dentro de `CamerasModule` / `CamerasView`.
- **Plan B recomendado:** Si el uso de cámara requiere estabilidad 24/7 o foco/exposición avanzada, migrar la captura de `getUserMedia` a `CameraX` nativo.

**Criterio de listo:**
- El celular opera toda la noche sin calentarse, con brillo real atenuado y cámara lista bajo demanda.

---

## Decisiones pendientes antes de empezar
- ¿El celular dedicado tiene pantalla **OLED/AMOLED** o **LCD**?
- ¿Estará siempre enchufado (con cargador inteligente o límite de carga al 80%)?
- ¿La vista en vivo de la cámara vivirá solo en `StandbyView` o también aparecerá en `CamerasView`?
