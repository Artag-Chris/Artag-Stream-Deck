import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServerApp } from './bootstrap.js';

const PORT = Number(process.env.PORT || 3030);
const BOOT_MODE = process.env.ARTAG_BOOT_MODE === '1';

function requestBootModeHandoff(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/internal/handoff',
        method: 'POST',
        timeout: 1500,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data) as { handoff?: boolean };
            resolve(parsed.handoff === true);
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

function checkExistingDeckServer(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/ping',
        method: 'GET',
        timeout: 1500,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data) as { service?: string };
            resolve(parsed.service === 'artag-stream-deck-server');
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

let app: ReturnType<typeof createServerApp> | null = null;
let shuttingDown = false;

const shutdown = (code = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\nDeteniendo Artag Stream Deck PC Server...');
  try {
    app?.stop();
  } catch (err) {
    console.error('[Server] Error al detener:', err);
  }
  setTimeout(() => process.exit(code), 150).unref();
};

process.on('unhandledRejection', (reason) => {
  console.error('[Server] Promesa no controlada:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Server] Excepción no capturada:', err);
});

async function main() {
  if (!BOOT_MODE) {
    const handedOff = await requestBootModeHandoff(PORT);
    if (handedOff) {
      console.log('[Server] Relevando instancia Pre-Login en puerto', PORT);
      await new Promise((r) => setTimeout(r, 450));
    }
  }

  app = createServerApp({
    bootMode: BOOT_MODE,
    onHandoffRequest: () => shutdown(0),
  });

  try {
    await app.start(PORT);
  } catch (err) {
    const errno = err as NodeJS.ErrnoException;
    try {
      app.stop();
    } catch {
      // ignore cleanup errors
    }
    app = null;
    if (errno?.code === 'EADDRINUSE') {
      const isDeckAlreadyRunning = await checkExistingDeckServer(PORT);
      if (isDeckAlreadyRunning) {
        console.error(
          `[Server] El puerto ${PORT} ya está en uso por otra instancia de Artag Stream Deck Server. Cerrando esta copia para evitar un proceso zombie.`
        );
      } else {
        console.error(
          `[Server] El puerto ${PORT} ya está ocupado por otro programa. Libera el puerto ${PORT} o inicia con la variable PORT=<otro_puerto>.`
        );
      }
      process.exit(1);
    }
    throw err;
  }
  const ip = app.getLocalIp();
  const pairing = app.getActivePairingCode();
  const deviceCount = app.getPairedDeviceCount();
  console.log('============================================');
  console.log(
    BOOT_MODE
      ? '  Artag Stream Deck PC Server v2.2.0 [PRE-LOGIN]'
      : '  Artag Stream Deck PC Server v2.2.0'
  );
  console.log('============================================');
  console.log(`  Local HTTP:   http://localhost:${PORT}/api/ping`);
  console.log(`  Client WS:    ws://${ip}:${PORT}/ws/client (auth requerida)`);
  console.log(`  Browser WS:   ws://127.0.0.1:${PORT}/ws/bridge (solo loopback)`);
  console.log(`  Dispositivos: ${deviceCount} vinculados`);
  if (pairing) {
    console.log('--------------------------------------------');
    console.log(`  CODIGO DE EMPAREJAMIENTO: ${pairing.code}`);
    console.log('  (Valido por 15 min - usalo en la app Android)');
  }
  console.log('============================================');

  // Auto-restart when `npm run build -w @artag/pc-server` updates dist/*.js
  if (!BOOT_MODE && process.env.ARTAG_NO_AUTO_RELOAD !== '1') {
    const distDir = path.dirname(fileURLToPath(import.meta.url));
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const watcher = fs.watch(distDir, { recursive: true }, (_event, filename) => {
        if (!filename || !filename.endsWith('.js')) return;
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          console.log(`[Server] Build actualizado (${filename}). Reiniciando automáticamente...`);
          watcher.close();
          shutdown(0);
        }, 1500);
        reloadTimer.unref?.();
      });
      watcher.unref?.();
      console.log('  Auto-reload:  activo (observando dist/*.js)');
    } catch {
      // Ignore if recursive watch is unavailable on this OS
    }
  }
}

main().catch((err) => {
  console.error('[Server] Error fatal al iniciar:', err);
  process.exit(1);
});

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
