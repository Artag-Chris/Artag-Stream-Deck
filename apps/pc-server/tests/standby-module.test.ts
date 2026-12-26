import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INITIAL_STANDBY_CONFIG, type StandbyConfig } from '@artag/contracts';
import { StandbyModule } from '../src/application/modules/standby/StandbyModule.js';
import type { StandbyConfigPort } from '../src/domain/ports/out/StandbyConfigPort.js';
import { requiredRoleForAction } from '../src/infrastructure/utils/authPolicy.js';

function makeStore() {
  let saved: StandbyConfig = { ...INITIAL_STANDBY_CONFIG };
  const store: StandbyConfigPort = {
    load: () => ({ ...saved }),
    save: (cfg) => {
      saved = { ...cfg };
    },
  };
  return { store, getSaved: () => saved };
}

test('StandbyModule switches mode, applies RGB preset and persists config', async () => {
  const { store, getSaved } = makeStore();
  const mod = new StandbyModule(store);

  const res = await mod.executeAction('set_ambient', { preset: 'cyber', brightness: 75 });
  assert.equal(res.ok, true);
  assert.equal(mod.getState().config.mode, 'ambient');
  assert.equal(mod.getState().config.ambientPreset, 'cyber');
  assert.equal(mod.getState().config.ambientEffect, 'breathe');
  assert.equal(getSaved().brightness, 75);

  const wallRes = await mod.executeAction('update_config', {
    wallpaperUrl: 'https://example.com/bg.jpg',
    mode: 'wallpaper',
    clockStyle: 'flip',
  });
  assert.equal(wallRes.ok, true);
  assert.equal(mod.getState().config.clockStyle, 'flip');
  assert.equal(getSaved().wallpaperUrl, 'https://example.com/bg.jpg');
});

test('StandbyModule emits 80% battery and overheating warnings', async () => {
  const { store } = makeStore();
  const mod = new StandbyModule(store);

  await mod.executeAction('report_telemetry', {
    deviceId: 'old-phone',
    batteryPercent: 85,
    charging: true,
    temperatureC: 35,
  });
  assert.match(mod.getState().batteryWarning, /85%/);

  await mod.executeAction('report_telemetry', {
    deviceId: 'old-phone',
    batteryPercent: 60,
    charging: false,
    temperatureC: 44,
  });
  assert.match(mod.getState().batteryWarning, /44/);

  await mod.executeAction('report_telemetry', {
    deviceId: 'old-phone',
    batteryPercent: 55,
    charging: false,
    temperatureC: 30,
  });
  assert.equal(mod.getState().batteryWarning, '');
});

test('StandbyModule supports alert pulse and authPolicy allows viewer refresh only', async () => {
  const { store } = makeStore();
  const mod = new StandbyModule(store);

  const res = await mod.executeAction('trigger_alert_pulse', {
    color: '#22c55e',
    label: 'Agente listo',
    durationMs: 4000,
  });
  assert.equal(res.ok, true);
  assert.equal(mod.getState().activeAlertPulse?.label, 'Agente listo');
  assert.equal(requiredRoleForAction('standby', 'refresh'), 'viewer');
  assert.equal(requiredRoleForAction('standby', 'set_ambient'), 'control');
});
