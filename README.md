# Artag Stream Deck (v2)

Panel táctil nativo para Android (**Acer Iconia Tab A10**) con servidor Windows en **Arquitectura Hexagonal** y sistema **modular enchufable**.

## Arquitectura del Monorepo

```text
├── packages/
│   └── contracts/              # Contratos TypeScript y protocolo WebSocket compartido
├── apps/
│   ├── pc-server/              # Servidor Windows (Arquitectura Hexagonal: domain / application / infrastructure)
│   └── tablet-app/             # App Android nativa (Vite + TypeScript + Capacitor)
└── extensions/
    └── browser-bridge/         # Extensión Manifest V3 (Chrome/Edge) para control preciso de módulos web
```

## Módulos Incluidos

### 1. YouTube (`youtube`)
- **Abrir / Enfocar automático:** Al tocar YouTube en la tablet, si no está abierto lo abre en el navegador; si ya está abierto en otra pestaña o ventana minimizada, activa la pestaña y enfoca la ventana en Windows.
- **Controles dedicados:** Play/Pausa, Anterior, Siguiente, -10s / +10s, Volumen propio del reproductor (botones + slider táctil 0–100%), Mute, Pantalla Completa, Modo Cine, Subtítulos, Inicio.
- **Estado en vivo:** Miniatura, título, canal y barra de progreso en tiempo real.
- **Búsqueda y reproducción directa:** Busca videos desde la tablet sin interrumpir lo que estás viendo y tócalo para reproducirlo al instante en el PC.

## Inicio Rápido

### 1. Instalar dependencias y compilar
```powershell
npm install
npm run build
npm test
```

### 2. Iniciar el servidor PC (Windows)
```powershell
npm run start:server
```
Escucha en el puerto `3030`:
- Tablet WebSocket: `ws://<IP_LOCAL>:3030/ws/client`
- Extensión navegador WebSocket: `ws://127.0.0.1:3030/ws/bridge`

### 3. Cargar la extensión en Chrome / Edge
1. Abre `chrome://extensions` o `edge://extensions`.
2. Activa el **Modo de desarrollador**.
3. Haz clic en **Cargar descomprimida** y selecciona la carpeta `extensions/browser-bridge`.

### 4. Compilar e instalar el APK en la tablet Acer A10
```powershell
npm run android:sync
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
Set-Location apps\tablet-app\android
.\gradlew.bat assembleDebug
```
El APK queda en `apps/tablet-app/android/app/build/outputs/apk/debug/app-debug.apk`.

## Cómo agregar un nuevo módulo
1. Define el contrato del módulo en `packages/contracts/src/modules/<modulo>.ts`.
2. Implementa `DeckModulePort` en `apps/pc-server/src/application/modules/<modulo>/`.
3. Regístralo en `apps/pc-server/src/bootstrap.ts`.
4. Crea su submenú táctil en `apps/tablet-app/src/ui/views/modules/`.
