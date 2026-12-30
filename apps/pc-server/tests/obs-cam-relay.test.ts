import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { ObsCamRelay } from '../src/infrastructure/adapters/in/obs-cam/ObsCamRelay.js';

const FAKE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

function listenRandom(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
      resolve(addr.port);
    });
  });
}

test('ObsCamRelay handles binary JPEG push, status, snapshot, viewer HTML and MJPEG stream', async () => {
  const relay = new ObsCamRelay();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (!relay.serveHttp(req, res, u.pathname)) {
      res.writeHead(404);
      res.end();
    }
  });
  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname === '/ws/obs-cam/push') {
      relay.handleUpgrade(req, socket, head, u, 'Fallback');
    } else {
      socket.destroy();
    }
  });

  const port = await listenRandom(server);
  try {
    // Initially inactive and snapshot returns 404
    const initialStatus = await fetch(`http://127.0.0.1:${port}/api/obs-cam/status`).then((r) => r.json());
    assert.equal(initialStatus.active, false);
    assert.equal(initialStatus.frameCount, 0);

    const missingSnap = await fetch(`http://127.0.0.1:${port}/api/obs-cam/snapshot.jpg`);
    assert.equal(missingSnap.status, 404);

    // Connect producer and send meta + JPEG frame
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/obs-cam/push?device=Redmi&w=3840&h=2160`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    ws.send(JSON.stringify({ width: 3840, height: 2160, deviceName: 'Redmi 4K' }));
    ws.send(FAKE_JPEG);
    // Ignore non-JPEG binary payload
    ws.send(Buffer.from([0x00, 0x01, 0x02, 0x03]));

    await new Promise((r) => setTimeout(r, 80));

    const st = await fetch(`http://127.0.0.1:${port}/api/obs-cam/status`).then((r) => r.json());
    assert.equal(st.active, true);
    assert.equal(st.deviceName, 'Redmi 4K');
    assert.equal(st.width, 3840);
    assert.equal(st.height, 2160);
    assert.equal(st.frameCount, 1);

    const snapRes = await fetch(`http://127.0.0.1:${port}/api/obs-cam/snapshot.jpg`);
    assert.equal(snapRes.status, 200);
    assert.equal(snapRes.headers.get('content-type'), 'image/jpeg');
    const snapBuf = Buffer.from(await snapRes.arrayBuffer());
    assert.deepEqual(snapBuf, FAKE_JPEG);

    const viewHtml = await fetch(`http://127.0.0.1:${port}/api/obs-cam/view`).then((r) => r.text());
    assert.ok(viewHtml.includes('/api/obs-cam/stream.mjpg'));

    // MJPEG stream immediately sends latest cached frame
    const mjpegController = new AbortController();
    const mjpegRes = await fetch(`http://127.0.0.1:${port}/api/obs-cam/stream.mjpg`, {
      signal: mjpegController.signal,
    });
    assert.equal(mjpegRes.status, 200);
    assert.ok((mjpegRes.headers.get('content-type') || '').includes('multipart/x-mixed-replace'));
    const reader = mjpegRes.body!.getReader();
    const firstChunk = await reader.read();
    const chunkText = Buffer.from(firstChunk.value || []).toString('ascii');
    assert.ok(chunkText.includes('--artagobscam'));
    mjpegController.abort();

    ws.close();
    await new Promise((r) => setTimeout(r, 50));
  } finally {
    relay.close();
    server.close();
  }
});
