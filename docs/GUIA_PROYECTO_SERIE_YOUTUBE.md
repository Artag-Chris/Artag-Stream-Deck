# Artag Stream Deck — Guía Completa para Serie de YouTube

> Un documento pensado para **exponer, explicar y grabar** el proyecto paso a paso: qué es, cómo nació, qué arquitectura y tecnologías usa, qué hace cada uno de los **13 módulos**, cómo se aseguró y puso en producción, y una propuesta de episodios lista para grabar.

---

## 1. La idea (¿por qué existe esto?)
La mayoría de los Stream Decks comerciales son botones físicos caros que solo hacen atajos simples. **Artag Stream Deck** nació con una idea distinta:

> **Convertir cualquier tablet, celular viejo, PC secundario o Android Box en el centro de mando de todo tu ecosistema** — sin pagar suscripciones, sin depender de nubes ajenas y dándole segunda vida a hardware que ya tienes en casa.

Hoy no es solo una app de botones: es un **sistema nervioso personal** que conecta tu **PC Windows**, tu servidor **Proxmox 24/7**, tus **agentes de IA**, tus **juegos**, tus **cámaras**, tu **streaming** y tu **búsqueda de trabajo / redes sociales**.

---

## 2. Arquitectura y Stack Tecnológico

```mermaid
flowchart TB
  subgraph CLIENT["Cliente Móvil / Tablet (Capacitor + Android)"]
    UI["apps/tablet-app<br/>TypeScript + Vite + CSS (dvh/dvw/clamp)"]
    NAT["Puente Nativo Java (ArtagNative)<br/>Notificaciones · BT · Share Intent · Voz"]
  end

  subgraph CORE["Servidor PC (Windows)"]
    WS["WebSocketGateway + REST<br/>RBAC (admin/control/viewer) + TLS opcional"]
    MODS["13 Módulos Pluggables<br/>Arquitectura Hexagonal"]
  end

  subgraph SHARED["Contratos Compartidos"]
    CT["packages/contracts<br/>Tipos TypeScript únicos"]
  end

  subgraph HUB["Proxmox 24/7 (VM104 + Share Hub)"]
    SH["apps/share-hub<br/>Archivos · Portapapeles · WoL"]
    IA["Docker: atiende · cv-harness<br/>social-harness · doc-harness"]
  end

  CLIENT <-->|"WebSocket + Token"| WS
  WS --- MODS
  MODS <-->|"REST + JWT auto-refresh"| IA
  MODS <-->|"HTTP/WS"| SH
  CT -.->|"Tipado compartido"| CLIENT
  CT -.->|"Tipado compartido"| CORE
```

### Stack principal
- **Monorepo TypeScript** (npm workspaces):
  - `packages/contracts`: única fuente de verdad de tipos, estados y protocolos entre cliente y servidor.
  - `apps/pc-server`: **Node.js + TypeScript + `ws`**, diseñado con **Arquitectura Hexagonal** (puertos y adaptadores). Cada módulo vive aislado y los módulos pesados se auto-detectan según lo que tengas instalado.
  - `apps/tablet-app`: **TypeScript + Vite + CSS moderno responsive** (`dvh`, `dvw`, `clamp()`) con *lazy loading* por módulo, empaquetada como APK nativo con **Capacitor (Android)**.
  - `apps/share-hub`: servicio ligero 24/7 en **Node.js/TS** para compartir archivos, portapapeles y enviar **Wake-on-LAN** desde cualquier red.
- **Bridge Nativo Android (`ArtagNative` en Java):**
  - Notificaciones reales en segundo plano (`DeckAlertService`).
  - Control Bluetooth y lectura de periféricos.
  - **Android Share Intent** (*Compartir → Artag Stream Deck* para textos, links, fotos y archivos).
  - **Dictado por voz nativo** (`RecognizerIntent`, `es-CO`).
- **Tests automatizados:** `node:test` + `assert/strict` (**102 pruebas pasando**: 95 en `pc-server` + 7 en `share-hub`).
- **CI/CD:** GitHub Actions (`.github/workflows/android-apk.yml`) para compilar y publicar APKs automáticamente en tags `v*`.

---

## 3. Los 13 módulos (qué hace cada uno)

| # | Módulo | Qué hace (explicado simple) | Lo más genial |
| --- | --- | --- | --- |
| 1 | **`youtube`** | Control remoto del navegador (play, pausa, búsqueda, cerrar pestañas) | **Cola compartida** entre varios celulares desde el sofá con auto-avance |
| 2 | **`steam`** | Biblioteca, amigos, descargas, Big Picture y mods | Notifica al celular/reloj cuando termina una descarga |
| 3 | **`recomp`** | Lanzador y catálogo de juegos recompilados | Integración directa con **Mods** de GameBanana |
| 4 | **`playnite`** | Biblioteca unificada (557 juegos: Steam, Epic, GOG, Local) | Exportador propio en PowerShell + **vista previa de mods** incluso en juegos *no instalados* |
| 5 | **`system`** | Métricas CPU/GPU/RAM, energía, explorador de archivos, capturas y mouse/teclado remoto | Control total del PC aunque no estés en el escritorio |
| 6 | **`agents`** | Control multi-harness de IA (**Antigravity** y **OpenCode** con OpenRouter `:free`; `gemini-cli` listo y opcional) | **Mission Control** extensible, **auto-fallback** cuando se acaban límites, prompts rápidos, voz nativa, `Copiar últ.`, `→ Share`, cerrar harness remoto |
| 7 | **`cameras`** | Cámaras en vivo (WebRTC/MJPEG), armado de movimiento y alertas con snapshots | Funciona también fuera de casa vía relay |
| 8 | **`macros`** | Botones personalizables para apps, atajos y rutinas | Integrados dentro del Hub de **Juegos** |
| 9 | **`obs`** | Cambio de escenas, stream, grabación y transiciones | Listo para enlazarse con **Tally Light** en el reloj |
| 10 | **`share`** | Enviar textos, links, imágenes y archivos entre PC, tablet y celular | **Portapapeles compartido** + Android Share Intent + sin nube de terceros |
| 11 | **`devices`** | Periféricos y baterías agrupados por equipo (**PC, Tablet, Celular**) | Alertas nativas de batería baja (≤20% / ≤10%) y base para **emparejar 2 bocinas BT** |
| 12 | **`personal`** (*Carrera & Redes*) | Conecta con los Dockers de **Proxmox VM104** (`cv-harness`, `outreach`, `social-harness`) | **Cero contraseñas extra en móvil**: `pc-server` renueva el JWT de `atiende` por detrás |
| 13 | **`standby`** (*Reloj & Luz RGB*) | Convierte un celular viejo en reloj OLED/Flip/Analógico, wallpaper y mini barra RGB | **Control remoto en vivo** por WebSocket, *pixel shift* anti-burn-in, alerta batería 80% y pulsos automáticos de agentes |

> Bonus UX: **Steam, Recomp, Playnite y Macros** se agruparon en un solo **Hub de Juegos** estilo *selector*, y todo se reordena arrastrando tarjetas con el dedo.

---

## 4. Seguridad (¿por qué no es un juguete inseguro?)
Cuando le das control de tu PC a un celular por red, la seguridad importa desde el día 1:
- **Emparejamiento por código de 6 dígitos** de un solo uso (con *rate limit* y tokens hasheados en `auth.json`).
- **Roles reales (`admin` / `control` / `viewer`)** con revocación y cambio de rol **en vivo** sobre WebSockets abiertos.
- **UI visual de dispositivos vinculados:** nombres reales, `Este equipo`, punto verde en línea y revocación en 2 toques.
- **Archivos secretos endurecidos (`secureFile.ts`):** escritura atómica + permisos restringidos (`icacls` / `chmod 600`).
- **Validación de URLs y rutas (`urlSecurity.ts`):** bloquea `zip-slip`, rutas UNC/temporales, esquemas peligrosos y ataques SSRF/metadata.
- **TLS opcional** + autenticación por `Sec-WebSocket-Protocol` (`artag-deck`).
- **Hardening de PowerShell:** elevación controlada (`Enable-ElevatedServer.ps1 -Limited`) y desinstalador limpio (`uninstall-pc.ps1`).

---

## 5. Cómo se configuró y puso en producción (uso diario real)
1. **Servidor PC (`ArtagStreamDeckServer`):**
   - Compilado con `npm run build` (`contracts` → `pc-server` → `share-hub` → `tablet-app`).
   - Corre como tarea programada de Windows en segundo plano en `:3030` (modo **Pre-Login** opcional para encender/desbloquear antes de iniciar sesión).
2. **Proxmox 24/7 (`VM104`):**
   - Corre los servicios Docker de `IA engeneer` (`atiende :3013`, `cv-harness :3100`, `social-harness :3200`, `doc-harness :3300`) + **Share Hub / puente Wake-on-LAN**.
3. **Acceso dentro y fuera de casa:**
   - **En casa:** LAN Wi‑Fi (`192.168.1.x`) + **ADB por Wi‑Fi** para desplegar APKs en segundos en tablet y celular.
   - **Fuera de casa:** **Tailscale** (red privada cifrada) con cambio en 1 toque entre perfil `Casa` y `Remoto`.
4. **APK Android:**
   - `npx cap sync android` + `.\gradlew.bat assembleDebug` (local) o workflow automático en GitHub Actions para releases.
   - Despliegue rápido por `adb push` + `pm install -r` sin cables.
5. **Extensión de navegador (`BrowserBridge`):**
   - Se conecta por WebSocket loopback a `pc-server` para controlar pestañas de **YouTube** en tiempo real.

---

## 6. Propuesta de Serie para YouTube (lista para grabar)

| Episodio | Título gancho | Qué muestras en cámara |
| --- | --- | --- |
| **Ep. 1** | *"Hice mi propio Stream Deck con una tablet vieja (y hace mucho más)"* | Demo rápida en vivo: WoL, YouTube cola, Juegos, Agentes IA, Reloj RGB |
| **Ep. 2** | *"La arquitectura: un monorepo, 13 módulos y cero dependencias raras"* | Diagrama Mermaid, `packages/contracts`, hexagonal en `pc-server`, lazy loading en tablet |
| **Ep. 3** | *"Convirtiendo un celular + tablet en control de Agentes IA con auto-fallback"* | **Mission Control**, **Antigravity + OpenCode (`OpenRouter :free`)**, rotación automática al agotar cuota, voz nativa |
| **Ep. 4** | *"El Hub de Juegos definitivo: Steam + Playnite (557 juegos) + Mods desde el sofá"* | Exportador Playnite, vista previa de mods en juegos no instalados, **Moonlight** en TV / Claro Box |
| **Ep. 5** | *"Seguridad real: cómo no dejarle tu PC abierto a la red"* | RBAC (`admin/control/viewer`), auditorías, `secureFile.ts`, revocación en vivo de sockets |
| **Ep. 6** | *"De una app a un ecosistema casero: Proxmox, Share Hub y hardware reciclado"* | `cv-harness` + Outreach en frío, `social-harness`, enchufes inteligentes al 80%, torre vieja y **2 bocinas Bluetooth** |

### Tips de grabación para que sea entretenida
- **Arranca cada episodio con el problema real** (ej. *"me da pereza pararme al PC solo para cerrar una pestaña de YouTube o aprobar un agente"*).
- **Muestra errores reales que ocurrieron** (el `401` de OpenCode, el BOM de PowerShell 5.1, `promptOutbox` bloqueando la cola, el `decodeURIComponent` de la auditoría): a la audiencia tech le encantan los *debugs* reales.
- **Cierra cada capítulo con un mini resultado visual** (encender el PC, cambiar el color del reloj remoto, lanzar un juego o aprobar un correo en frío desde el sofá).

---

## 7. Lo que viene (próximos capítulos)
- **Emparejamiento de 2 bocinas Bluetooth** dentro del módulo **`devices`** (TWS / Auracast vs. **VoiceMeeter** con compensación de latencia).
- **Claro Box / Android TV como receptor esclavo** (Moonlight + control ADB desde el Deck).
- **RAM nueva en Proxmox** (llegada estimada: **12 de enero**) + **Home Assistant** + enchufes inteligentes locales (corte al 80%).
- **Cámara remota para OBS + Tally Light** y **torre vieja** (NAS / backups / lab / centro de medios).
