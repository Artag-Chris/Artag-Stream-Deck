import { createServerApp } from './bootstrap.js';

const PORT = Number(process.env.PORT || 3030);
const app = createServerApp();

app.start(PORT).then(() => {
  const ip = app.getLocalIp();
  const pairing = app.getActivePairingCode();
  const deviceCount = app.getPairedDeviceCount();
  console.log('============================================');
  console.log('  Artag Stream Deck PC Server v2.2.0');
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
});

const shutdown = () => {
  console.log('\nDeteniendo Artag Stream Deck PC Server...');
  app.stop();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
