import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { INITIAL_CAMERAS_STATE, type RemoteCameraNode } from '@artag/contracts';
import { CamerasModule } from '../src/application/modules/cameras/CamerasModule.js';
import type { CamerasPort } from '../src/domain/ports/out/CamerasPort.js';
import type { WindowControlPort } from '../src/domain/ports/out/WindowControlPort.js';
import type { RemoteCameraNodesStorePort } from '../src/infrastructure/adapters/out/cameras/LocalRemoteCameraNodesStore.js';
import { ObsCamRelay } from '../src/infrastructure/adapters/in/obs-cam/ObsCamRelay.js';

const FAKE_JPEG_A = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0xff, 0xd9]);
const FAKE_JPEG_B = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);

function createFakePorts(): {
  camerasPort: CamerasPort;
  windowControl: WindowControlPort;
  nodesStore: RemoteCameraNodesStorePort & { saved: RemoteCameraNode[] };
} {
  let saved: RemoteCameraNode[] = [];
  const camerasPort: CamerasPort = {
    async getSnapshot() {
      return { ...INITIAL_CAMERAS_STATE };
    },
    async upsertCamera() {
      throw new Error('unused');
    },
    async deleteCamera() {},
    async setArmed() {},
    async setAllArmed() {},
    async clearEvents() {},
    async configureRelay() {
      return false;
    },
    dispose() {},
  };
  const windowControl: WindowControlPort = {
    async openUrl() {},
    async openApp() {},
    async sendMediaKey() {},
    async focusBrowserTab() {
      return false;
    },
  } as unknown as WindowControlPort;
  const nodesStore: RemoteCameraNodesStorePort & { saved: RemoteCameraNode[] } = {
    get saved() {
      return saved;
    },
    load() {
      return saved.map((n) => ({ ...n }));
    },
    save(nodes) {
      saved = nodes.map((n) => ({ ...n }));
    },
  };
  return { camerasPort, windowControl, nodesStore };
}

describe('CamerasModule multi-camera remote nodes', () => {
  it('registers, toggles individually, renames and deletes multiple camera nodes', async () => {
    const { camerasPort, windowControl, nodesStore } = createFakePorts();
    const mod = new CamerasModule(camerasPort, windowControl, false, nodesStore);

    await mod.executeAction('register_remote_node', { id: 'note8t', name: 'Redmi Note 8T' });
    await mod.executeAction('register_remote_node', { id: 'tablet', name: 'Tablet Acer' });

    await mod.executeAction('set_remote_node', {
      id: 'note8t',
      enabled: true,
      resolution: '480p',
      facing: 'user',
      fps: 60, // clamped to 30
      quality: 30, // clamped to 40
    });

    let nodes = mod.getState().remoteNodes;
    assert.equal(nodes.length, 2);
    const n8 = nodes.find((n) => n.id === 'note8t')!;
    const tab = nodes.find((n) => n.id === 'tablet')!;
    assert.equal(n8.enabled, true);
    assert.equal(n8.resolution, '480p');
    assert.equal(n8.fps, 30);
    assert.equal(n8.quality, 40);
    assert.equal(tab.enabled, false);

    // Overheat protection shuts down only the overheating camera
    await mod.executeAction('report_remote_node_telemetry', {
      id: 'note8t',
      temperatureC: 45.2,
      batteryPercent: 84,
      streaming: true,
    });
    assert.equal(mod.getState().remoteNodes.find((n) => n.id === 'note8t')!.enabled, false);
    assert.ok(mod.getState().remoteNodes.find((n) => n.id === 'note8t')!.warning.includes('45.2°C'));

    await mod.executeAction('rename_remote_node', { id: 'tablet', name: 'Acer Estudio' });
    assert.equal(mod.getState().remoteNodes.find((n) => n.id === 'tablet')!.name, 'Acer Estudio');

    await mod.executeAction('delete_remote_node', { id: 'note8t' });
    nodes = mod.getState().remoteNodes;
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].id, 'tablet');
    mod.dispose();
  });

  it('ObsCamRelay serves independent snapshots and statuses per camId', async () => {
    const relay = new ObsCamRelay();
    relay.pushFrame(FAKE_JPEG_A, 'note8t');
    relay.pushFrame(FAKE_JPEG_B, 'tablet');

    const server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (!relay.serveHttp(req, res, u.pathname)) {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    try {
      const resA = await fetch(`http://127.0.0.1:${addr.port}/api/obs-cam/note8t/snapshot.jpg`);
      const resB = await fetch(`http://127.0.0.1:${addr.port}/api/obs-cam/tablet/snapshot.jpg`);
      const snapA = Buffer.from(await resA.arrayBuffer());
      const snapB = Buffer.from(await resB.arrayBuffer());
      assert.deepEqual(snapA, FAKE_JPEG_A);
      assert.deepEqual(snapB, FAKE_JPEG_B);

      const all = await fetch(`http://127.0.0.1:${addr.port}/api/obs-cam/status`).then((r) => r.json());
      assert.equal(all.streams.length, 2);
    } finally {
      relay.close();
      server.close();
    }
  });
});
