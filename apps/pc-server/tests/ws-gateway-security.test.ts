import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import WebSocket from 'ws';
import { WebSocketGateway } from '../src/infrastructure/adapters/in/ws/WebSocketGateway.js';
import { BrowserBridgeAdapter } from '../src/infrastructure/adapters/out/browser/BrowserBridgeAdapter.js';
import type { AuthPort, PairedDevice } from '../src/domain/ports/out/AuthPort.js';
import type { DeckUseCases } from '../src/domain/ports/in/DeckUseCases.js';

function makeStubAuth(): AuthPort {
  const adminDevice: PairedDevice = {
    id: 'dev_1',
    name: 'Test Tablet',
    role: 'admin',
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
  };
  const viewerDevice: PairedDevice = {
    id: 'dev_2',
    name: 'Guest Viewer',
    role: 'viewer',
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
  };
  const controlDevice: PairedDevice = {
    id: 'dev_3',
    name: 'Guest Control',
    role: 'control',
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
  };
  return {
    isAuthRequired: () => true,
    verifyToken: (token: string) => {
      if (token === 'valid-token') return adminDevice;
      if (token === 'viewer-token') return viewerDevice;
      if (token === 'control-token') return controlDevice;
      return null;
    },
    createPairingCode: (_ttl, role) => ({ code: '123456', expiresAt: Date.now() + 300_000, role }),
    getActivePairingCode: () => ({ code: '123456', expiresAt: Date.now() + 300_000 }),
    redeemPairingCode: () => ({ ok: false, status: 400, error: 'disabled' }),
    listDevices: () => [adminDevice, viewerDevice, controlDevice],
    revokeDevice: () => false,
    setDeviceRole: () => true,
  };
}

function makeStubUseCases(): DeckUseCases {
  return {
    listModules: () => [],
    getAllStates: () => ({}),
    getTelemetry: () => ({
      cpu: 10,
      ramPercent: 50,
      ramUsedGb: '8.0',
      ramTotalGb: '16.0',
      hostname: 'test-pc',
      ip: '127.0.0.1',
      uptimeMin: 1,
      bridgeConnected: false,
    }),
    openModule: async () => ({ result: { ok: true, message: 'ok' }, state: {} }),
    executeAction: async () => ({ ok: true, message: 'ok' }),
    onModuleStateChange: () => () => {},
  };
}

function getPort(gateway: WebSocketGateway): number {
  const server = (gateway as unknown as { httpServer: http.Server }).httpServer;
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return addr.port;
}

function httpRequest(
  port: number,
  method: string,
  urlPath: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => resolve({ status: res.statusCode || 0, body: data }));
    });
    req.on('error', reject);
    req.end();
  });
}

function connectWs(
  url: string,
  headers: Record<string, string>
): Promise<{ ok: boolean; status?: number; ws?: WebSocket }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    let settled = false;
    ws.once('open', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: true, ws });
    });
    ws.once('unexpected-response', (_req, res) => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, status: res.statusCode });
    });
    ws.once('error', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false });
    });
  });
}

test('WebSocketGateway: blocks non-extension origins on /ws/bridge and validates loopback Host/Origin', async () => {
  const gateway = new WebSocketGateway(makeStubUseCases(), new BrowserBridgeAdapter(), makeStubAuth(), 'test');
  await gateway.start(0);
  const port = getPort(gateway);

  try {
    const evilBridge = await connectWs(`ws://127.0.0.1:${port}/ws/bridge`, {
      Origin: 'https://evil.example',
    });
    assert.equal(evilBridge.ok, false);
    assert.equal(evilBridge.status, 403);

    const noOriginBridge = await connectWs(`ws://127.0.0.1:${port}/ws/bridge`, {});
    assert.equal(noOriginBridge.ok, false);
    assert.equal(noOriginBridge.status, 403);

    const extBridge = await connectWs(`ws://127.0.0.1:${port}/ws/bridge`, {
      Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
    });
    assert.equal(extBridge.ok, true);
    extBridge.ws?.close();

    const badHostHandoff = await httpRequest(port, 'POST', '/api/internal/handoff', {
      Host: 'evil.example',
    });
    assert.equal(badHostHandoff.status, 403);

    const badOriginHandoff = await httpRequest(port, 'POST', '/api/internal/handoff', {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example',
    });
    assert.equal(badOriginHandoff.status, 403);

    const okHandoff = await httpRequest(port, 'POST', '/api/internal/handoff', {
      Host: `127.0.0.1:${port}`,
    });
    assert.equal(okHandoff.status, 200);

    const badOriginPairCode = await httpRequest(port, 'POST', '/api/pair/code', {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example',
    });
    assert.equal(badOriginPairCode.status, 403);

    const remoteDevices = await httpRequest(port, 'GET', '/api/devices', {
      Host: 'evil.example',
      Authorization: 'Bearer valid-token',
    });
    assert.equal(remoteDevices.status, 200);
    const remoteJson = JSON.parse(remoteDevices.body) as Record<string, unknown>;
    assert.equal('activePairing' in remoteJson, false);

    const localDevices = await httpRequest(port, 'GET', '/api/devices', {
      Host: `127.0.0.1:${port}`,
    });
    assert.equal(localDevices.status, 200);
    const localJson = JSON.parse(localDevices.body) as Record<string, unknown>;
    assert.equal('activePairing' in localJson, true);

    const viewerPairCode = await httpRequest(port, 'POST', '/api/pair/code', {
      Host: 'evil.example',
      Authorization: 'Bearer viewer-token',
    });
    assert.equal(viewerPairCode.status, 403);

    const controlDelete = await httpRequest(port, 'DELETE', '/api/devices/dev_1', {
      Host: 'evil.example',
      Authorization: 'Bearer control-token',
    });
    assert.equal(controlDelete.status, 403);

    const viewerFrame = await httpRequest(port, 'GET', '/api/desktop/frame', {
      Host: 'evil.example',
      Authorization: 'Bearer viewer-token',
    });
    assert.equal(viewerFrame.status, 403);

    const adminPairCode = await httpRequest(port, 'POST', '/api/pair/code', {
      Host: 'evil.example',
      Authorization: 'Bearer valid-token',
    });
    assert.equal(adminPairCode.status, 200);

    const pingRes = await httpRequest(port, 'GET', '/api/ping', {
      Host: `127.0.0.1:${port}`,
    });
    assert.equal(pingRes.status, 200);
    const pingJson = JSON.parse(pingRes.body) as Record<string, unknown>;
    assert.equal(pingJson.tlsEnabled, false);

    const protoWs = await new Promise<{ ok: boolean; protocol?: string }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/client`, [
        'artag-deck',
        'artag.token.valid-token',
      ]);
      ws.once('open', () => {
        const protocol = ws.protocol;
        ws.close();
        resolve({ ok: true, protocol });
      });
      ws.once('error', () => resolve({ ok: false }));
    });
    assert.equal(protoWs.ok, true);
    assert.equal(protoWs.protocol, 'artag-deck');

    const malformedProto = await new Promise<{ ok: boolean; status?: number }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/client`, [
        'artag-deck',
        'artag.token.%',
      ]);
      ws.once('open', () => {
        ws.close();
        resolve({ ok: true });
      });
      ws.once('unexpected-response', (_req, res) => {
        resolve({ ok: false, status: res.statusCode });
      });
      ws.once('error', () => resolve({ ok: false }));
    });
    assert.equal(malformedProto.ok, false);
    assert.equal(malformedProto.status, 401);

    const viewerScreenshots = await httpRequest(port, 'GET', '/api/screenshots', {
      Host: 'evil.example',
      Authorization: 'Bearer viewer-token',
    });
    assert.equal(viewerScreenshots.status, 403);
  } finally {
    gateway.stop();
  }
});
