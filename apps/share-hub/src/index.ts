import { createShareHubRuntime } from './bootstrap.js';

const runtime = createShareHubRuntime();

await runtime.start();

const shutdown = async () => {
  console.log('[share-hub] Shutting down...');
  await runtime.stop();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
