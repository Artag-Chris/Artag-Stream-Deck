import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { ObsH264Relay } from '../src/infrastructure/adapters/in/obs-cam/ObsH264Relay.js';

const FAKE_SPS_PPS = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1e, 0x00, 0x00, 0x00, 0x01, 0x68, 0xce, 0x38, 0x80]);
const FAKE_IDR = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x01, 0x02, 0x03]);

test('ObsH264Relay accepts chunked Annex-B push and fans out SPS/PPS + IDR to viewers', async () => {
  const relay = new ObsH264Relay();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const pushMatch = u.pathname.match(/^\/api\/obs-cam\/([a-zA-Z0-9_-]+)\/h264\/push$/);
    if (pushMatch && req.method === 'POST') {
      relay.handlePush(req, res, pushMatch[1], u);
      return;
    }
    if (!relay.serveHttp(req, res, u.pathname)) {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };

  try {
    const pushReq = http.request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/api/obs-cam/tabletacer/h264/push?device=Tablet+Acer&w=1920&h=1080&fps=30',
      headers: { 'Content-Type': 'video/h264', 'Transfer-Encoding': 'chunked' },
    });
    pushReq.write(FAKE_SPS_PPS);
    await new Promise((r) => setTimeout(r, 40));

    const st = await fetch(`http://127.0.0.1:${port}/api/obs-cam/tabletacer/h264/status`).then((r) =>
      r.json()
    );
    assert.equal(st.active, true);
    assert.equal(st.width, 1920);
    assert.equal(st.height, 1080);
    assert.equal(st.fps, 30);

    // Late-joining viewer immediately receives cached SPS/PPS and subsequent IDR frame
    const controller = new AbortController();
    const viewRes = await fetch(`http://127.0.0.1:${port}/api/obs-cam/tabletacer/stream.h264`, {
      signal: controller.signal,
    });
    assert.equal(viewRes.status, 200);
    assert.equal(viewRes.headers.get('content-type'), 'video/h264');

    const reader = viewRes.body!.getReader();
    const first = await reader.read();
    assert.deepEqual(Buffer.from(first.value || []), FAKE_SPS_PPS);

    pushReq.write(FAKE_IDR);
    const second = await reader.read();
    assert.deepEqual(Buffer.from(second.value || []), FAKE_IDR);

    controller.abort();
    pushReq.end();
    await new Promise((r) => setTimeout(r, 40));
  } finally {
    relay.close();
    server.close();
  }
});
