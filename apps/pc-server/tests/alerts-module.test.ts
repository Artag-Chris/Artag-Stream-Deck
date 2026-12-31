import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AlertConfig } from '@artag/contracts';
import type { AlertsStorePort } from '../src/domain/ports/out/AlertsStorePort.js';
import { AlertsModule } from '../src/application/modules/alerts/AlertsModule.js';

function createMemoryStore(initial: Partial<AlertConfig> | null = null): AlertsStorePort {
  let saved: AlertConfig | null = null;
  return {
    load: () => saved || initial,
    save: (cfg) => {
      saved = structuredClone(cfg);
    },
  };
}

test('AlertsModule emits pulses, sounds, respects cooldown and quiet hours', async () => {
  const pulses: Array<{ color: string; label: string; durationMs: number }> = [];
  let fakeNow = new Date('2026-12-30T14:00:00');
  const mod = new AlertsModule(createMemoryStore(), {
    onPulse: (p) => pulses.push(p),
    now: () => fakeNow,
  });

  // Fires agents:done during daytime -> pulse + sound
  assert.equal(mod.emitEvent('agents:done', 'Build listo'), 1);
  assert.equal(pulses.length, 1);
  assert.equal(pulses[0].color, '#22c55e');
  assert.equal(mod.getState().lastSoundCue?.sound, 'chime');

  // Cooldown suppresses duplicate within 5s
  fakeNow = new Date('2026-12-30T14:00:02');
  assert.equal(mod.emitEvent('agents:done', 'Dup'), 0);

  // Quiet hours (23:30) keeps visual pulse but silences sound cue
  fakeNow = new Date('2026-12-30T23:30:00');
  const prevSoundId = mod.getState().lastSoundCue?.id;
  assert.equal(mod.emitEvent('agents:done', 'Noche'), 1);
  assert.equal(pulses.length, 2);
  assert.equal(mod.getState().lastSoundCue?.id, prevSoundId);
  assert.equal(mod.getState().history[0].silencedByQuietHours, true);
});

test('AlertsModule supports upsert, toggle, delete and blocks non-LAN webhooks', async () => {
  const mod = new AlertsModule(createMemoryStore());

  const badWebhook = await mod.executeAction('upsert_rule', {
    eventKey: 'custom:ping',
    name: 'Bad',
    webhookUrl: 'https://example.com/hook',
  });
  assert.equal(badWebhook.ok, false);

  const okRule = await mod.executeAction('upsert_rule', {
    eventKey: 'custom:plug',
    name: 'Enchufe 80%',
    color: '#f97316',
    sound: 'soft_ping',
    webhookUrl: 'http://192.168.80.27:8123/api/webhook/plug',
  });
  assert.equal(okRule.ok, true);
  const createdId = (okRule.data as { id: string }).id;

  const toggled = await mod.executeAction('toggle_rule', { id: createdId, enabled: false });
  assert.equal(toggled.ok, true);
  assert.equal(mod.getState().config.rules.find((r) => r.id === createdId)?.enabled, false);

  const deleted = await mod.executeAction('delete_rule', { id: createdId });
  assert.equal(deleted.ok, true);
  assert.equal(mod.getState().config.rules.some((r) => r.id === createdId), false);
});
