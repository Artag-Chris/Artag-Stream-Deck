import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { WebSocketGateway } from '../src/infrastructure/adapters/in/ws/WebSocketGateway.js';
import type { DeckUseCases } from '../src/domain/ports/in/DeckUseCases.js';
import type { AuthPort } from '../src/domain/ports/out/AuthPort.js';
import { BrowserBridgeAdapter } from '../src/infrastructure/adapters/out/browser/BrowserBridgeAdapter.js';

function createStubUseCases(): DeckUseCases {
  return {
    getModules: () => [],
    getModuleState: () => undefined,
    openModule: async () => ({ ok: true }),
    executeAction: async () => ({ ok: true }),
    onModuleStateChange: () => () => {},
    getTelemetry: () => ({
      hostname: 'test-host',
      ip: '127.0.0.1',
      uptimeSec: 1,
      bridgeConnected: false,
      activeClients: 0,
      cpuPercent: 0,
      ramPercent: 0,
      ramUsedGb: 0,
      ramTotalGb: 0,
    }),
  } as unknown as DeckUseCases;
}

function createStubAuth(): AuthPort {
  return {
    isAuthRequired: () => false,
    verifyToken: () => null,
    getActivePairingCode: () => null,
    regeneratePairingCode: () => ({ code: '000000', expiresAt: Date.now() + 60_000 }),
    pairDevice: () => ({ ok: false, error: 'disabled' }),
    listDevices: () => [],
    revokeDevice: () => false,
  } as unknown as AuthPort;
}

test('WebSocketGateway.start rejects cleanly with EADDRINUSE when port is already occupied', async () => {
  const blocker = http.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '0.0.0.0', () => resolve()));
  const addr = blocker.address();
  assert.ok(addr && typeof addr !== 'string');
  const busyPort = addr.port;

  const gateway = new WebSocketGateway(
    createStubUseCases(),
    new BrowserBridgeAdapter(),
    createStubAuth()
  );

  try {
    await assert.rejects(
      () => gateway.start(busyPort),
      (err: NodeJS.ErrnoException) => err.code === 'EADDRINUSE'
    );
  } finally {
    gateway.stop();
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  }
});
