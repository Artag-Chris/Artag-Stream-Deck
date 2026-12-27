# Plan: Generación de Imágenes (Nano Banana) y Video (Veo) con Gemini API

## Objetivo
Integrar generación/edición de **imágenes (Nano Banana)** y **video corto (Veo)** en Artag Stream Deck y `social-harness` usando la **Gemini API oficial** (`GEMINI_API_KEY` de Google AI Studio), **100% a demanda** (nunca automático).

> **Nota importante sobre plan/cuotas:** la suscripción **Google AI Pro** cubre la app web/móvil de Gemini (y beneficios del consumidor), mientras que **`GEMINI_API_KEY` (Google AI Studio)** maneja sus propias cuotas/facturación de API. Por eso toda generación llevará **botón explícito + aviso de cuota** (y en video, confirmación previa).

---

## Casos de uso principales
1. **`Carrera & Redes` (`social-harness`):**
   - Desde una idea lista en la pestaña **Redes**, botón **`Generar portada / miniatura`** → devuelve la imagen al **Share Hub** / móvil lista para publicar.
2. **`Reloj & Luz RGB` (`standby`):**
   - Botón **`Crear wallpaper con IA`** → genera el fondo (ideal `9:16` / `16:9` OLED) y lo aplica al instante en el celular reloj.
3. **`OBS` / `YouTube`:**
   - Miniaturas y fondos de escena rápidos desde la tablet sin abrir editores pesados.
4. **Video corto (`Veo`):**
   - Job asíncrono bajo demanda para clips cortos de B-roll/reels, guardando el `.mp4` en disco y enviándolo al **Share Hub**.

---

## Arquitectura (modular y segura)
- **Variable de entorno en Windows (nunca en git):**
  ```powershell
  setx GEMINI_API_KEY "tu_key_de_google_ai_studio"
  ```
- **Adaptador en `pc-server`:**
  - `apps/pc-server/src/infrastructure/adapters/out/gemini/GeminiMediaAdapter.ts`
  - Dos métodos limpios:
    - `generateImage({ prompt, aspectRatio })` → guarda PNG/JPG en `%APPDATA%\ArtagStreamDeck\media\` y devuelve ruta/URL local.
    - `generateVideo({ prompt, durationSec, aspectRatio })` → inicia operación asíncrona, hace polling seguro y guarda el `.mp4`.
- **Integración con módulos existentes:**
  - Exponer `generate_media_image` / `generate_media_video` protegidos por rol (`admin` o `control` con confirmación) en `PersonalModule` / `StandbyModule` / `ShareModule`.
  - Enviar automáticamente el archivo generado a la bandeja de **Share Hub** si el usuario lo elige.

---

## Fases
1. **Fase 1 — Imágenes (Nano Banana):**
   - Configurar `GEMINI_API_KEY`, verificar modelos de imagen activos en AI Studio.
   - Implementar `GeminiMediaAdapter.generateImage()` + pruebas unitarias.
   - Conectar botón en **`Reloj & Luz RGB`** (*Crear wallpaper*) y **`Carrera & Redes → Redes`** (*Generar portada*).
2. **Fase 2 — Video corto (Veo):**
   - Implementar `generateVideo()` con confirmación previa y estado en progreso.
   - Guardar `.mp4` local y enviarlo al **Share Hub** al terminar.
