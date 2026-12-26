# Plan: Hub Personal — Integración con `IA engeneer`

## Objetivo
Convertir Artag Stream Deck en el **control remoto privado y sin fricción** de tus proyectos en `C:\Users\scris\OneDrive\Escritorio\IA engeneer` (`cv-harness`, `social-harness`, `doc-harness` y `atiende`):

- **Cero contraseñas extra en celular/tablet:** el servidor del Deck (`pc-server`) guarda y renueva la sesión JWT de `atiende` una sola vez en disco seguro (`secureFile.ts`).
- **Enfoque 80/20 (no duplicar el `dashboard/`):** la edición pesada (editor Canva de HV, editor por bloques de documentos, configuración de fuentes) sigue en Next.js; en el Deck solo viven las **acciones rápidas móviles** que hoy se pierden por fricción.

---

## Arquitectura (modular y escalable)

```text
Celular / Tablet (ya emparejados con el Deck)
        │  WebSocket / REST (rol control | admin)
        ▼
pc-server · módulo `hub` (o `personal`)
  ├── adapters/out/ia/AtiendeAuthClient.ts     (token/refresh JWT guardado con secureFile.ts)
  ├── adapters/out/ia/CvHarnessClient.ts       (vacantes, outreach, notificaciones)
  ├── adapters/out/ia/SocialHarnessClient.ts   (tendencias, ideas, borradores, métricas)
  └── adapters/out/ia/DocHarnessClient.ts      (transformación rápida de archivos)
        │  REST + Bearer JWT (mismo JWT_SECRET de atiende)
        ▼
APIs existentes en PC / Proxmox / Tailscale
```

**Seguridad:**
- Todas las acciones del módulo exigen rol `control` o `admin` (nunca `viewer`).
- Credenciales de `atiende` y URLs base viven en `%APPDATA%\ArtagStreamDeck\personal-hub.json` (escrito con `secureFile.ts`), nunca en el cliente móvil ni en git.
- `outreach` respeta siempre la regla de diseño de `cv-harness`: **ningún correo sale automáticamente; todo borrador requiere aprobación humana.**

---

## Pestañas del módulo (`PersonalView.ts` + sub-vistas pequeñas)

### 1. `Vacantes` (`cv-harness`)
- Lista filtrada por buen match (ej. ≥ 70%, `Remota`, `Nuevas`).
- Acciones rápidas por fila:
  - **`Aplicar ↗`** (abre URL real del aviso).
  - **`Copiar URL`**.
  - **`Marcar aplicada`** / descartar.
  - **`Generar / Ver HV`** (enlace o descarga PDF directa al móvil/Share Hub).
- Botón **`Buscar ahora`** (dispara ciclo de fuentes) + resumen de notificaciones (`GET /notifications`).

### 2. `En frío (Outreach)` (`cv-harness/outreach`)
Usando los endpoints ya existentes en `outreach.controller.ts`:
- `GET /outreach/stats` → contador compacto (pendientes, aprobados, enviados, respuestas).
- `GET /outreach/drafts?status=pending` → cola de borradores listos para revisar en el sofá.
- Acciones en 2 toques:
  - **`Aprobar`** (`POST /outreach/drafts/:id/approve`)
  - **`Rechazar`** (`POST /outreach/drafts/:id/reject`)
  - **`Copiar mensaje / Abrir correo`** (`mailto:` en móvil) + **`Marcar enviado`** (`POST /outreach/drafts/:id/mark-sent`)
  - **`Follow-up`** (`POST /outreach/drafts/:id/follow-up`)
  - **`Buscar email`** si falta contacto (`POST /outreach/companies/:id/find-email`)
- Botón **`Sincronizar desde vacantes`** (`POST /outreach/sync-from-vacancies`).

### 3. `Redes` (`social-harness`)
- Resumen rápido de **métricas y rendimiento** (`/profiles/:profileId/growth`, `/performance`).
- **Tendencias e ideas** listas en el calendario (`/signals`, `/profiles/:profileId/ideas`).
- Botón **`Generar borrador`** → **`Copiar caption`** listo para pegar en Instagram, TikTok, YouTube o LinkedIn desde el celular.
- Botón **`Correr ciclo`** (`/profiles/:profileId/run`).

### 4. `Docs` (`doc-harness`) — opcional en fase posterior
- Subir o compartir un PDF/DOCX/XLSX → elegir operación rápida (`Reescribir`, `Anonimizar`, `Convertir a PDF/DOCX`) → descargar resultado desde el mismo móvil o enviarlo al Share Hub.

---

## Fases de implementación

### Fase 1 — Conexión base + `Vacantes` + `Outreach` (mayor impacto)
- Contrato `packages/contracts/src/modules/personal.ts`.
- `AtiendeAuthClient.ts` + `CvHarnessClient.ts` en `pc-server`.
- `PersonalModule.ts` + registro en `bootstrap.ts` y `authPolicy.ts`.
- `PersonalView.ts` (pestañas `Vacantes` y `En frío`) + `personal.css` (`dvh`, `dvw`, `clamp()`).
- **Criterio de listo:** abrir el Deck en el celular sin escribir contraseña, revisar una vacante ≥ 70%, aprobar un borrador de *outreach*, copiar el mensaje y marcarlo como enviado.

### Fase 2 — `Redes` (`social-harness`) + Router de `Compartir`
- `SocialHarnessClient.ts` + pestaña `Redes` (métricas rápidas, ideas, generar/copiar borrador).
- Integrar el **Android Share Intent** actual como router rápido:
  - Link de empleo → `cv-harness` (vacante manual).
  - Link de TikTok/YouTube/artículo → `social-harness` (inspiración manual) o cola de YouTube.
  - Archivo/texto general → `Share Hub` (como hoy).

### Fase 3 — Alertas + Integración con `[StandBy]` + `Docs`
- Conectar notificaciones de `cv-harness` (vacante top / lote de *outreach* listo) y `social-harness` (ideas nuevas) al canal unificado de alertas del Deck (y pulso de color en el celular reloj de [PLAN_RELOJ_CAMARA.md](./PLAN_RELOJ_CAMARA.md)).
- `DocHarnessClient.ts` + pestaña `Docs` rápida.

---

## Variables / Config a definir antes de programar
- URL base de `cv-harness`, `social-harness`, `doc-harness` y `atiende` (localhost/LAN/Tailscale).
- Credencial inicial de `atiende` (o API token de servicio) guardada solo en el `pc-server`.
- ID de perfil por defecto en `cv-harness` y `social-harness`.
