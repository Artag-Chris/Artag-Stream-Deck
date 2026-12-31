import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_STANDBY_CONFIG, type StandbyConfig } from '@artag/contracts';
import { StandbyModule } from '../src/application/modules/standby/StandbyModule.js';
import type { StandbyConfigPort } from '../src/domain/ports/out/StandbyConfigPort.js';

function createMemoryStore(
  initial: Partial<StandbyConfig> = {}
): StandbyConfigPort & { saved: StandbyConfig | null } {
  let current: StandbyConfig = { ...INITIAL_STANDBY_CONFIG, ...initial };
  return {
    saved: null,
    load() {
      return { ...current };
    },
    save(cfg: StandbyConfig) {
      current = { ...cfg };
      this.saved = { ...cfg };
    },
  };
}

describe('StandbyModule remote OBS camera control', () => {
  it('enables and configures remote camera via set_camera with clamping', async () => {
    const store = createMemoryStore();
    const mod = new StandbyModule(store);

    const res = await mod.executeAction('set_camera', {
      enabled: true,
      resolution: '480p',
      facing: 'user',
      fps: 60, // clamped to 30
      quality: 20, // clamped to 40
    });

    assert.equal(res.ok, true);
    const cfg = mod.getState().config;
    assert.equal(cfg.cameraEnabled, true);
    assert.equal(cfg.cameraResolution, '480p');
    assert.equal(cfg.cameraFacing, 'user');
    assert.equal(cfg.cameraFps, 30);
    assert.equal(cfg.cameraQuality, 40);
    assert.equal(store.saved?.cameraEnabled, true);
  });

  it('auto-disables remote camera on overheat telemetry (>= 44C)', async () => {
    const store = createMemoryStore({ cameraEnabled: true });
    const mod = new StandbyModule(store);

    const res = await mod.executeAction('report_telemetry', {
      deviceId: 'note8t',
      deviceName: 'Redmi Note 8T',
      batteryPercent: 82,
      charging: true,
      temperatureC: 44.5,
    });

    assert.equal(res.ok, true);
    assert.equal(mod.getState().config.cameraEnabled, false);
    assert.ok(mod.getState().batteryWarning.includes('44.5°C'));
    assert.equal(store.saved?.cameraEnabled, false);
  });

  it('disables remote camera cleanly via set_camera', async () => {
    const store = createMemoryStore({ cameraEnabled: true });
    const mod = new StandbyModule(store);

    const res = await mod.executeAction('set_camera', { enabled: false });
    assert.equal(res.ok, true);
    assert.equal(mod.getState().config.cameraEnabled, false);
  });
});
