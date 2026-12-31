import test from 'node:test';
import assert from 'node:assert/strict';
import type { CameraItem, CamerasState } from '@artag/contracts';
import {
  buildCameraViewerUrl,
  CamerasModule,
} from '../src/application/modules/cameras/CamerasModule.js';
import type {
  CamerasPort,
  UpsertCameraInput,
} from '../src/domain/ports/out/CamerasPort.js';
import type { WindowControlPort } from '../src/domain/ports/out/WindowControlPort.js';

function createMocks() {
  const openedUrls: string[] = [];
  let cameras: CameraItem[] = [];
  let relayConnected = false;
  let relayUrl = '';
  let lastNotif: CamerasState['lastMotionNotification'] = null;
  let events: CamerasState['events'] = [];

  const windowControl: WindowControlPort = {
    async focusWindowByTitle() {
      return true;
    },
    async focusWindowByProcess() {
      return true;
    },
    async openUrl(url: string) {
      openedUrls.push(url);
    },
    async sendMediaKey() {},
    dispose() {},
  };

  const camerasPort: CamerasPort = {
    async getSnapshot(): Promise<CamerasState> {
      return {
        cameras: cameras.map((c) => ({ ...c })),
        remoteNodes: [],
        events: [...events],
        lastMotionNotification: lastNotif,
        armedCount: cameras.filter((c) => c.motionArmed).length,
        relayConnected,
        relayUrl,
        updatedAt: Date.now(),
      };
    },
    async upsertCamera(input: UpsertCameraInput): Promise<CameraItem> {
      const cam: CameraItem = {
        id: input.id || 'cam_1',
        name: input.name,
        url: input.url,
        streamName: input.streamName || 'camara_usb',
        rawStreamName: input.rawStreamName || 'camara_raw',
        preferredMode: input.preferredMode || 'webrtc',
        motionArmed: Boolean(input.motionArmed),
        sensitivity: input.sensitivity ?? 60,
        cooldownSec: input.cooldownSec ?? 25,
        lastMotionAt: 0,
        status: input.motionArmed ? 'watching' : 'idle',
      };
      const idx = cameras.findIndex((c) => c.id === cam.id);
      if (idx >= 0) cameras[idx] = cam;
      else cameras.push(cam);
      return cam;
    },
    async deleteCamera(id: string) {
      cameras = cameras.filter((c) => c.id !== id);
    },
    async setArmed(id: string, armed: boolean) {
      cameras = cameras.map((c) =>
        c.id === id ? { ...c, motionArmed: armed, status: armed ? 'watching' : 'idle' } : c
      );
    },
    async setAllArmed(armed: boolean) {
      cameras = cameras.map((c) => ({
        ...c,
        motionArmed: armed,
        status: armed ? 'watching' : 'idle',
      }));
    },
    async clearEvents() {
      events = [];
      lastNotif = null;
    },
    async configureRelay(url: string, token: string) {
      relayUrl = url;
      relayConnected = Boolean(url && token);
      return relayConnected;
    },
    dispose() {},
  };

  return {
    windowControl,
    camerasPort,
    openedUrls,
    simulateMotion(camId: string, camName: string) {
      const evt = {
        id: 'mot_1001',
        cameraId: camId,
        cameraName: camName,
        score: 6.4,
        detectedAt: Date.now(),
        snapshotId: 'mot_1001',
      };
      events = [evt, ...events];
      lastNotif = evt;
    },
  };
}

test('CamerasModule: upsert, arm motion sensor, notify subscribers and open in PC browser', async () => {
  const mocks = createMocks();
  const mod = new CamerasModule(mocks.camerasPort, mocks.windowControl, false);

  const states: CamerasState[] = [];
  const unsub = mod.subscribe((st) => states.push(st as CamerasState));

  const badRes = await mod.executeAction('upsert_camera', { name: 'Test', url: '' });
  assert.equal(badRes.ok, false);

  const addRes = await mod.executeAction('upsert_camera', {
    name: 'Oficina Proxmox',
    url: 'http://192.168.80.27:1984',
    streamName: 'camara_usb',
    preferredMode: 'webrtc',
  });
  assert.equal(addRes.ok, true);
  assert.equal(mod.getState().cameras.length, 1);
  assert.equal(mod.getState().armedCount, 0);

  const armRes = await mod.executeAction('set_armed', { id: 'cam_1', armed: true });
  assert.equal(armRes.ok, true);
  assert.equal(mod.getState().armedCount, 1);
  assert.equal(mod.getState().cameras[0].status, 'watching');

  // Simulate motion event from Proxmox / watcher
  mocks.simulateMotion('cam_1', 'Oficina Proxmox');
  await mod.refresh();
  assert.equal(mod.getState().lastMotionNotification?.id, 'mot_1001');
  assert.equal(mod.getState().events.length, 1);
  assert.ok(states.length >= 3);

  const openRes = await mod.executeAction('open_in_pc_browser', { id: 'cam_1' });
  assert.equal(openRes.ok, true);
  assert.equal(
    mocks.openedUrls[0],
    'http://192.168.80.27:1984/stream.html?src=camara_usb&mode=webrtc'
  );

  // Check MJPEG viewer URL builder
  assert.equal(
    buildCameraViewerUrl(mod.getState().cameras[0], 'mjpeg'),
    'http://192.168.80.27:1984/stream.html?src=camara_raw&mode=mjpeg'
  );

  await mod.executeAction('clear_events');
  assert.equal(mod.getState().events.length, 0);

  await mod.executeAction('delete_camera', { id: 'cam_1' });
  assert.equal(mod.getState().cameras.length, 0);

  unsub();
  mod.dispose();
});
