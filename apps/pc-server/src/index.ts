import { createServerApp } from './bootstrap.js';

const PORT = Number(process.env.PORT || 3030);
const app = createServerApp();

app.start(PORT).then(() => {
  const ip = app.getLocalIp();
  console.log('============================================');
  console.log('  Artag Stream Deck PC Server v2.0.0');
  console.log('============================================');
  console.log(`  Local HTTP:   http://localhost:${PORT}/api/health`);
  console.log(`  Tablet WS:    ws://${ip}:${PORT}/ws/client`);
  console.log(`  Browser WS:   ws://127.0.0.1:${PORT}/ws/bridge`);
  console.log('============================================');
});

const shutdown = () => {
  console.log('\nDeteniendo Artag Stream Deck PC Server...');
  app.stop();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
