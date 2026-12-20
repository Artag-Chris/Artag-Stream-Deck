import test from 'node:test';
import assert from 'node:assert/strict';
import { SystemModule } from '../src/application/modules/system/SystemModule.js';
import type { SystemControlPort } from '../src/domain/ports/out/SystemControlPort.js';
import type { HardwareMonitorPort } from '../src/domain/ports/out/HardwareMonitorPort.js';
import type { BrowserBridgePort } from '../src/domain/ports/out/BrowserBridgePort.js';
import type { ScreenshotFile, ScreenshotPort } from '../src/domain/ports/out/ScreenshotPort.js';
import type { RemoteDesktopPort } from '../src/domain/ports/out/RemoteDesktopPort.js';
import type { ScreenshotInfo } from '@artag/contracts';

function createSystemMocks() {
  const calls: string[] = [];
  let audio = { volume: 60, muted: false, micMuted: false };

  const systemControl: SystemControlPort = {
    async getAudioState() {
      return { ...audio };
    },
    async setMasterVolume(vol) {
      audio = { ...audio, volume: vol, muted: false };
      calls.push(`vol:${vol}`);
      return { ...audio };
    },
    async adjustMasterVolume(delta) {
      audio = { ...audio, volume: Math.max(0, Math.min(100, audio.volume + delta)) };
      calls.push(`volDelta:${delta}`);
      return { ...audio };
    },
    async toggleMasterMute() {
      audio = { ...audio, muted: !audio.muted };
      calls.push(`mute:${audio.muted}`);
      return { ...audio };
    },
    async toggleMicMute() {
      audio = { ...audio, micMuted: !audio.micMuted };
      calls.push(`micMute:${audio.micMuted}`);
      return { ...audio };
    },
    async openTarget(t) {
      calls.push(`open:${t}`);
    },
    async monitorsOff() {
      calls.push('monitorsOff');
    },
    async minimizeAll() {
      calls.push('minimizeAll');
    },
    async closeActiveWindow() {
      calls.push('closeActiveWindow');
    },
    async emptyRecycleBin() {
      calls.push('emptyRecycleBin');
    },
    async lockPc() {
      calls.push('lockPc');
    },
    async sleepPc() {
      calls.push('sleepPc');
    },
    async restartPc() {
      calls.push('restartPc');
    },
    async shutdownPc() {
      calls.push('shutdownPc');
    },
    async scheduleShutdown(min) {
      calls.push(`scheduleShutdown:${min}`);
    },
    async cancelShutdown() {
      calls.push('cancelShutdown');
    },
    async restartSunshine() {
      calls.push('restartSunshine');
    },
  };

  const hardwareMonitor: HardwareMonitorPort = {
    async getSpecs() {
      return {
        hostname: 'ARTAG-PC',
        osVersion: 'Windows 11',
        cpuModel: 'Intel Core i5-10300H',
        cpuCores: 8,
        gpuModel: 'NVIDIA GeForce GTX 1650',
        gpuVramTotalMb: 4096,
        ramTotalGb: 16,
        ip: '192.168.80.11',
      };
    },
    async getMetrics() {
      return {
        cpuPercent: 32,
        cpuTempC: 68,
        ramUsedGb: 8.4,
        ramTotalGb: 16,
        ramPercent: 52,
        gpuPercent: 45,
        gpuTempC: 61,
        gpuVramUsedMb: 1800,
        gpuVramTotalMb: 4096,
        gpuPowerW: 32,
        disks: [
          { drive: 'C:', label: 'OS', usedGb: 120, freeGb: 130, totalGb: 250, usedPercent: 48 },
        ],
        uptimeMin: 95,
      };
    },
    async getFpsSnapshot() {
      return { fps: 60, frametimeMs: 16.6, available: true };
    },
    dispose() {},
  };

  const browserBridge: BrowserBridgePort = {
    isConnected: () => true,
    async sendCommand(target, command) {
      calls.push(`bridge:${target}:${command}`);
      return { ok: true, data: { closed: 5 } } as never;
    },
    onEvent: () => () => {},
    onConnectionChange: () => () => {},
  };

  const screenshots: ScreenshotInfo[] = [];
  let captureCounter = 0;
  let folderOpened = 0;
  const screenshotPort: ScreenshotPort = {
    async capture() {
      captureCounter += 1;
      const shot: ScreenshotInfo = {
        id: `shot_${captureCounter}.png`,
        thumbId: `shot_${captureCounter}.thumb.jpg`,
        capturedAt: 1_700_000_000_000 + captureCounter,
        width: 1920,
        height: 1080,
        sizeBytes: 1024,
      };
      screenshots.unshift(shot);
      return shot;
    },
    async list(limit = 24) {
      return screenshots.slice(0, limit);
    },
    async read(id: string): Promise<ScreenshotFile | null> {
      if (id === 'shot_1.png') {
        return { data: new Uint8Array([1, 2, 3]), contentType: 'image/png' };
      }
      return null;
    },
    async openFolder() {
      folderOpened += 1;
    },
  };

  let remoteDesktopDisposed = 0;
  const remoteDesktop: RemoteDesktopPort = {
    async getFrame() {
      return {
        data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        contentType: 'image/jpeg',
        width: 1024,
        height: 576,
        capturedAt: 1_700_000_000_000,
      };
    },
    async movePointer(nx, ny) {
      calls.push(`desktop:move:${nx}:${ny}`);
    },
    async pointerButton(button, down, nx, ny) {
      calls.push(`desktop:button:${button}:${down}:${nx}:${ny}`);
    },
    async click(button, nx, ny) {
      calls.push(`desktop:click:${button}:${nx}:${ny}`);
    },
    async doubleClick(nx, ny) {
      calls.push(`desktop:double:${nx}:${ny}`);
    },
    async scroll(nx, ny, delta) {
      calls.push(`desktop:scroll:${nx}:${ny}:${delta}`);
    },
    async typeText(text) {
      calls.push(`desktop:text:${text}`);
    },
    async pressKey(key) {
      if (!['enter', 'ctrl_a', 'ctrl_v'].includes(key)) {
        throw new Error(`Tecla no soportada: ${key}`);
      }
      calls.push(`desktop:key:${key}`);
    },
    dispose() {
      remoteDesktopDisposed += 1;
    },
  };

  return {
    calls,
    systemControl,
    hardwareMonitor,
    browserBridge,
    screenshotPort,
    folderOpened: () => folderOpened,
    remoteDesktop,
    remoteDesktopDisposed: () => remoteDesktopDisposed,
  };
}

test('SystemModule loads specs, hardware metrics, gaming HUD, and controls audio/privacy/shutdown', async () => {
  const { calls, systemControl, hardwareMonitor, browserBridge } = createSystemMocks();
  const mod = new SystemModule(
    systemControl,
    hardwareMonitor,
    browserBridge,
    () => ({ name: 'Dusklight', source: 'recomp' }),
    false
  );

  const openRes = await mod.onOpen();
  assert.equal(openRes.ok, true);
  assert.equal(mod.getState().specs.gpuModel, 'NVIDIA GeForce GTX 1650');
  assert.equal(mod.getState().metrics.gpuTempC, 61);
  assert.equal(mod.getState().gamingHud.activeGameName, 'Dusklight');
  assert.equal(mod.getState().gamingHud.fps, 60);

  const volRes = await mod.executeAction('volume_set', { volume: 80 });
  assert.equal(volRes.ok, true);
  assert.equal(mod.getState().audio.volume, 80);

  const micRes = await mod.executeAction('mic_mute_toggle');
  assert.equal(micRes.ok, true);
  assert.equal(mod.getState().audio.micMuted, true);

  const tabsRes = await mod.executeAction('close_browser_tabs');
  assert.equal(tabsRes.ok, true);
  assert.ok(calls.includes('bridge:browser:close_all_tabs'));

  const schedRes = await mod.executeAction('schedule_shutdown', { minutes: 30 });
  assert.equal(schedRes.ok, true);
  assert.ok(mod.getState().shutdownScheduledAt !== null);

  const cancelRes = await mod.executeAction('cancel_shutdown');
  assert.equal(cancelRes.ok, true);
  assert.equal(mod.getState().shutdownScheduledAt, null);
});

test('SystemModule captures screenshots, keeps a gallery, exposes list and opens folder', async () => {
  const { calls, systemControl, hardwareMonitor, browserBridge, screenshotPort, folderOpened } =
    createSystemMocks();
  const mod = new SystemModule(
    systemControl,
    hardwareMonitor,
    browserBridge,
    () => null,
    false,
    undefined,
    undefined,
    screenshotPort
  );

  const first = await mod.executeAction('screenshot');
  assert.equal(first.ok, true);
  assert.equal(mod.getState().screenshots.length, 1);
  assert.equal(mod.getState().screenshots[0].id, 'shot_1.png');
  assert.equal(mod.getState().screenshots[0].width, 1920);
  assert.equal((first.data as { screenshot?: ScreenshotInfo }).screenshot?.thumbId, 'shot_1.thumb.jpg');

  // Refrescar el listado devuelve las capturas del disco en el estado
  const second = await mod.executeAction('screenshot');
  assert.equal(second.ok, true);
  const listRes = await mod.executeAction('screenshots_list');
  assert.equal(listRes.ok, true);
  assert.deepEqual(
    mod.getState().screenshots.map((s) => s.id),
    ['shot_2.png', 'shot_1.png']
  );

  const offRes = await mod.executeAction('monitors_off');
  assert.equal(offRes.ok, true);
  assert.ok(calls.includes('monitorsOff'));

  const folderRes = await mod.executeAction('open_screenshots_folder');
  assert.equal(folderRes.ok, true);
  assert.equal(folderOpened(), 1);
});

test('SystemModule reports a clear error when screenshot support is missing', async () => {
  const { systemControl, hardwareMonitor, browserBridge } = createSystemMocks();
  const mod = new SystemModule(systemControl, hardwareMonitor, browserBridge, () => null, false);

  const res = await mod.executeAction('screenshot');
  assert.equal(res.ok, false);
  assert.match(res.error || '', /captura/i);
  const listRes = await mod.executeAction('screenshots_list');
  assert.equal(listRes.ok, false);
  const deskRes = await mod.executeAction('desktop_input', { type: 'click', x: 0.5, y: 0.5 });
  assert.equal(deskRes.ok, false);
  assert.match(deskRes.error || '', /escritorio/i);
});

test('SystemModule drives remote desktop pointer, scroll, keyboard and text input', async () => {
  const { calls, systemControl, hardwareMonitor, browserBridge, remoteDesktop, remoteDesktopDisposed } =
    createSystemMocks();
  const mod = new SystemModule(
    systemControl,
    hardwareMonitor,
    browserBridge,
    () => null,
    false,
    undefined,
    undefined,
    undefined,
    remoteDesktop
  );

  assert.ok(mod.descriptor.capabilities.includes('desktop_input'));

  const frame = await remoteDesktop.getFrame();
  assert.equal(frame.contentType, 'image/jpeg');
  assert.equal(frame.width, 1024);

  assert.equal((await mod.executeAction('desktop_input', { type: 'move', x: 0.25, y: 0.75 })).ok, true);
  // Las coordenadas se limitan a 0..1
  assert.equal((await mod.executeAction('desktop_input', { type: 'move', x: 2, y: -1 })).ok, true);
  assert.ok(calls.includes('desktop:move:0.25:0.75'));
  assert.ok(calls.includes('desktop:move:1:0'));

  assert.equal((await mod.executeAction('desktop_input', { type: 'click', x: 0.1, y: 0.2 })).ok, true);
  assert.equal(
    (await mod.executeAction('desktop_input', { type: 'click', button: 'right', x: 0.1, y: 0.2 })).ok,
    true
  );
  assert.equal((await mod.executeAction('desktop_input', { type: 'rightclick', x: 0.3, y: 0.4 })).ok, true);
  assert.equal((await mod.executeAction('desktop_input', { type: 'doubleclick', x: 0.3, y: 0.4 })).ok, true);
  assert.equal((await mod.executeAction('desktop_input', { type: 'down', x: 0.5, y: 0.5 })).ok, true);
  assert.equal((await mod.executeAction('desktop_input', { type: 'up', x: 0.6, y: 0.6 })).ok, true);
  assert.equal((await mod.executeAction('desktop_input', { type: 'scroll', x: 0.5, y: 0.5, delta: -120 })).ok, true);
  assert.equal((await mod.executeAction('desktop_input', { type: 'key', key: 'enter' })).ok, true);
  assert.equal((await mod.executeAction('desktop_input', { type: 'text', text: 'hola' })).ok, true);

  assert.ok(calls.includes('desktop:click:left:0.1:0.2'));
  assert.ok(calls.includes('desktop:click:right:0.1:0.2'));
  assert.ok(calls.includes('desktop:click:right:0.3:0.4'));
  assert.ok(calls.includes('desktop:double:0.3:0.4'));
  assert.ok(calls.includes('desktop:button:left:true:0.5:0.5'));
  assert.ok(calls.includes('desktop:button:left:false:0.6:0.6'));
  assert.ok(calls.includes('desktop:scroll:0.5:0.5:-120'));
  assert.ok(calls.includes('desktop:key:enter'));
  assert.ok(calls.includes('desktop:text:hola'));

  // Validaciones de payload
  assert.equal((await mod.executeAction('desktop_input', { type: 'click', x: 'a', y: 0.5 })).ok, false);
  assert.equal((await mod.executeAction('desktop_input', { type: 'move' })).ok, false);
  assert.equal((await mod.executeAction('desktop_input', { type: 'scroll', x: 0.5, y: 0.5, delta: 0 })).ok, false);
  assert.equal((await mod.executeAction('desktop_input', { type: 'key' })).ok, false);
  assert.equal((await mod.executeAction('desktop_input', { type: 'key', key: 'nope' })).ok, false);
  assert.equal((await mod.executeAction('desktop_input', { type: 'text' })).ok, false);
  assert.equal((await mod.executeAction('desktop_input', { type: 'desconocida' })).ok, false);

  // Minimizar todo sigue disponible para el botón Escritorio
  const min = await mod.executeAction('minimize_all');
  assert.equal(min.ok, true);
  assert.ok(calls.includes('minimizeAll'));

  mod.dispose();
  assert.equal(remoteDesktopDisposed(), 1);
});
