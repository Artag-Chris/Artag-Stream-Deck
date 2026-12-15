import test from 'node:test';
import assert from 'node:assert/strict';
import { SystemModule } from '../src/application/modules/system/SystemModule.js';
import type { SystemControlPort } from '../src/domain/ports/out/SystemControlPort.js';
import type { HardwareMonitorPort } from '../src/domain/ports/out/HardwareMonitorPort.js';
import type { BrowserBridgePort } from '../src/domain/ports/out/BrowserBridgePort.js';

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

  return { calls, systemControl, hardwareMonitor, browserBridge };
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
