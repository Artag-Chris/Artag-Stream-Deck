# Plan Maestro — Fábrica de Videos con IA (Enfoque Motor Escalable)

> **Estado actual:** `origin/main` en `2a31b9c` — **`128/128` tests pasando** (`121` `pc-server` + `7` `share-hub`).
> **Filosofía:** **1 solo motor central** reutilizable + **`ChannelProfile`** por canal (escalable a 3, 5 o N canales sin duplicar código) + **Quality Gates** independientes en cada fase + **salida doble** (preview rápido al **Share Hub** + `.fcpxml` editable en **DaVinci Resolve Free**).

---

## 1. Lo que YA está construido y funcionando

| Componente | Archivo | Estado |
| :--- | :--- | :--- |
| Contratos multi-canal, `QualityGate`, `VoiceProfile`, `AssetAuditReport`, `EditPlan` | `packages/contracts/src/modules/videoFactory.ts` | ✅ Listo |
| Motor único de Quality Gates (7 fases, `maxIterations = 3`, redirección y escalado humano, `totalDurationMs`, `totalRetries`) | `apps/pc-server/src/application/modules/videoFactory/QualityGateEngine.ts` | ✅ Listo |
| Guard de tipografía y contraste WCAG (lista negra de fuentes genéricas, máx. 2 familias, `4.5:1` / `7:1`) | `apps/pc-server/src/application/modules/videoFactory/typographyGuard.ts` | ✅ Listo |
| Ejecutores Creador + Crítico (7 fases, regla anti-intro, *Variation Pool*, 3 miniaturas A/B/C, `ACT_STRUCTURE_REQUIRED`, `NO_SPED_UP_AUDIO`) | `apps/pc-server/src/application/modules/videoFactory/phaseRunners.ts` | ✅ Listo |
| Orquestador `VideoFactoryService` | `apps/pc-server/src/application/modules/videoFactory/VideoFactoryService.ts` | ✅ Listo |
| Persistencia local segura (`%APPDATA%\ArtagStreamDeck\video-factory\`, anti path-traversal) | `apps/pc-server/src/infrastructure/adapters/out/videoFactory/LocalVideoFactoryStore.ts` | ✅ Listo |
| Puerto desacoplado de voz IA (`VoicePort`) + adaptador `edge-tts` (`7.4.3`) | `apps/pc-server/src/domain/ports/out/VoicePort.ts`, `EdgeTtsVoiceAdapter.ts` | ✅ Listo (voz intercambiable) |
| Auditor técnico real (`ffprobe` + `ebur128` + `silencedetect` + `extractContactSheet`) | `apps/pc-server/src/infrastructure/adapters/out/media/MediaAssetAuditor.ts` | ✅ Listo |
| Exportador editable **FCPXML v1.9** para **DaVinci Resolve Free** + parser de timecodes + validaciones | `apps/pc-server/src/application/modules/videoFactory/fcpxmlExporter.ts` | ✅ Listo |
| Integración en **Artag Stream Deck** (panel 7 fases, selector canal, Top 3 títulos, botones A/B/C, métricas) | `DaVinciModule.ts`, `bootstrap.ts`, `DaVinciVideoFactoryPanel.ts`, `DaVinciView.ts` | ✅ Listo y desplegado en los 3 dispositivos |
| Primer proyecto editable real en disco `D:` | `D:\Artag-YouTube\03_episodios\mh-amatsu-demo\` (`edit-plan.json` + `amatsu_timeline.fcpxml`) | ✅ Listo |

### Pruebas reales completadas en Share Hub
- **Bishaten `v1`** (`39 s`, `19.7 MB`): primer corte con hook y normalización.
- **Bishaten `v2`** (`48 s`, `27.1 MB`): mapeo completo `0:00 → 4:44`, 4 actos reales, audio de cabalgata **silenciado** (sin efecto ardilla).
- **Amatsu `v1`** (`60 s`, `33.9 MB`): cacería de `12 min` → 4 actos renderizados por separado con `-ss`, pico `-3.9 dBFS`, `0` silencios.
- **Amatsu `v2`** (`1:58`, `56.2 MB`): `+30 s` en Acto II y Acto III, `crossfade` suave de `0.45 s` (video + audio), 3 zooms en momentos clave (`1.18×`, `1.22×`, `1.26×`), pico `-3.9 dBFS`, `0` silencios.

---

## 2. Reglas duras aprendidas (invariantes del motor)

1. **`NO_SPED_UP_AUDIO`**: nunca usar `atempo > 1.25` sobre clips con voz o gameplay. Todo speed-ramp (`4×` / `6×`) debe silenciar su audio original (`muteSourceAudio: true`) y usar ambiente/música a `1.0×`.
2. **`ACT_STRUCTURE_REQUIRED`**: nunca editar sin mapear el video completo primero y definir **Conflicto + Pregunta de retención + mínimo 3–4 Actos**.
3. **Veracidad visual en el cierre**: nunca poner `"CAZA COMPLETADA"` o similares si el clip no muestra el final real; usar cierre honesto (`CONTINUARÁ...`).
4. **Render por Actos con seek rápido (`-ss` antes de `-i`)**: evita decodificar minutos de video `50 Mbps` en un solo comando y permite re-renderizar **solo el Acto modificado**.
5. **Masterización de audio sin auto-gain inesperado**: usar siempre `loudnorm=I=-14:TP=-2.0:LRA=11,volume=-2.0dB,alimiter=limit=0.80:level=disabled` para clavar el pico bajo `-1.0 dBTP` sin que `alimiter` vuelva a subir la ganancia.
6. **Tipografía pro**: prohibidas `Arial`, `Calibri`, `Comic Sans MS`, `Times New Roman`, `Papyrus`, `Impact`, `Roboto` plano. Los `drawtext` con caja de FFmpeg son **solo guía de preview**, no el acabado final.

---

## 3. Roadmap del Motor (próxima fase, en orden de prioridad)

### Bloque A — Portabilidad multi-PC y Motor de Render por Actos (Prioridad #1)
- [ ] **Config portable (`VideoFactoryPathsConfig`):** mover rutas fijas (`D:\Artag-YouTube`, `D:\Videos`) a config/env vars (`ARTAG_VIDEO_FACTORY_ROOT`, `ARTAG_VIDEOS_DIR`) para correr idéntico en el PC principal o en el otro PC (`artagdev` / nodo de render).
- [ ] **`RendererPort` desacoplado:**
  - `FfmpegActRenderer`: renderiza cada `EditPlanSegment` en `cache/<planId>/<segmentHash>.mp4` (caché real: si solo cambias Acto III, los Actos I, II y IV se reutilizan en 0 s).
  - Soporta transiciones suaves (`xfade` + `acrossfade`), zooms suaves interpolados (evitar saltos bruscos de escala), y `NO_SPED_UP_AUDIO`.
- [ ] **Cola de renderizado (`RenderQueue`):** procesar 1..N jobs en segundo plano con progreso por acto, cancelación limpia y subida automática al **Share Hub** al terminar.

### Bloque B — Subtítulos Pro y Miniaturas Reales (Prioridad #2)
- [ ] **`SubtitlePort` (`faster-whisper` / `whisper.cpp` local):** generar timestamps palabra-por-palabra en JSON (`$0` API cost).
- [ ] **`RemotionRenderer` (o plantillas ASS/DaVinci):** reemplazar las cajas básicas de `drawtext` por subtítulos cinéticos reales con fuentes de marca (`Space Grotesk` / `Syne` / `Archivo Black`), sombra suave y resaltado por palabra.
- [ ] **Miniaturas reales (`canva` MCP + extractor de *hero frames*):**
  - Puntuar y extraer los 3–5 frames de mayor acción/contraste del video.
  - Generar las **3 variantes A/B/C reales** en Canva con tipografía display y contraste `>= 7:1` listas para *Test & Compare*.

### Bloque C — Flujo de Campo (`Share → Proyecto → DaVinci`) (Prioridad #3)
- [ ] Conectar el módulo **Share** para enviar grabaciones del celular directo a `<ARTAG_VIDEO_FACTORY_ROOT>\03_episodios\<episodio>\raw\` (o `01_broll_hardware\`).
- [ ] Disparar automáticamente `MediaAssetAuditor` (`ffprobe` + `ebur128` + `silencedetect`).
- [ ] Botón **`Enviar a DaVinci`** que actualice el `.fcpxml` del episodio.

### Bloque D — Escala a 3 Canales y Voz Definitiva (Prioridad #4)
- [ ] Crear los 3 perfiles reales en `profiles/<canal>.json` (nicho, paleta, combo de 2 fuentes, ritmo objetivo, referencias *Golden Benchmark*).
- [ ] Elegir el proveedor definitivo de voz en `VoicePort` (**ElevenLabs** / **OpenAI-Gemini TTS** / voz propia con EQ + compresión) — una voz distinta por canal.
- [ ] **Loop cerrado post-publicación:** guardar CTR, retención a los 30 s y AVD en cada perfil para afinar los umbrales de los críticos.

---

## 4. Cómo correr la fábrica en otro PC

1. Clonar el repo e instalar dependencias:
   ```powershell
   git clone https://github.com/Artag-Chris/Artag-Stream-Deck.git
   cd "Artag-Stream-Deck"
   npm install
   npm run build
   npm test
   ```
2. Instalar herramientas base: **`ffmpeg` + `ffprobe`** (en `PATH`), **Python 3.10+** (opcional `edge-tts` / `faster-whisper`).
3. Definir variables de entorno o perfil local:
   - `ARTAG_VIDEO_FACTORY_ROOT` (ej. `D:\Artag-YouTube` o `C:\Artag-YouTube`)
   - `ARTAG_VIDEOS_DIR` (ej. `D:\Videos`)
4. *(Opcional — Nodo de render)*: si el otro PC queda encendido con Tailscale, puede recibir `edit-plan.json` + clips vía **Share Hub**, renderizar sin frenar tu PC principal y devolver `.mp4` + `.fcpxml`.

---

## 5. Punto exacto para retomar en la próxima sesión

1. Empezar por **Bloque A**: crear `VideoFactoryPathsConfig` + `FfmpegActRenderer` con **caché por segmento/Acto** y **zoom suave interpolado**, más `RenderQueue` con notificación automática al **Share Hub**.
2. Definir el primero de tus **3 canales** para reemplazar los subtítulos `drawtext` por **Remotion + `faster-whisper`** (**Bloque B**).
