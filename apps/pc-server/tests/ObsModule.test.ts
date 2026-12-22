import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_OBS_STATE, type ObsState } from '@artag/contracts';
import { ObsModule } from '../src/application/modules/obs/ObsModule.js';
import type { ObsPort, ObsStateListener } from '../src/domain/ports/out/ObsPort.js';

function createMockObsPort(): ObsPort & { state: ObsState; emit(): void } {
  const listeners = new Set<ObsStateListener>();
  const mock: ObsPort & { state: ObsState; emit(): void } = {
    state: {
      ...INITIAL_OBS_STATE,
      installed: true,
      running: true,
      connected: true,
      wsEnabled: true,
      currentScene: 'Intro',
      scenes: [
        { name: 'Intro', index: 0 },
        { name: 'Juego', index: 1 },
      ],
      transitions: [
        { name: 'Fade', configurable: false },
        { name: 'Cut', configurable: false },
      ],
      currentTransition: 'Fade',
      transitionDurationMs: 300,
      audioInputs: [
        { name: 'Mic', kind: 'wasapi_input_capture', muted: false, volumeMul: 0.8, volumeDb: -1.9 },
      ],
    },
    isInstalled: () => true,
    getSnapshot: () => mock.state,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    start: () => {},
    refresh: async () => mock.state,
    launchObs: async () => {},
    setCurrentScene: async (name) => {
      mock.state = { ...mock.state, currentScene: name };
      mock.emit();
    },
    toggleStream: async () => {
      mock.state = { ...mock.state, streaming: !mock.state.streaming };
      mock.emit();
      return mock.state.streaming;
    },
    toggleRecord: async () => {
      mock.state = { ...mock.state, recording: !mock.state.recording };
      mock.emit();
      return mock.state.recording;
    },
    togglePauseRecord: async () => {
      mock.state = { ...mock.state, recordPaused: !mock.state.recordPaused };
      mock.emit();
      return mock.state.recordPaused;
    },
    toggleVirtualCam: async () => {
      mock.state = { ...mock.state, virtualCamActive: !mock.state.virtualCamActive };
      mock.emit();
      return mock.state.virtualCamActive;
    },
    setTransition: async (name) => {
      mock.state = { ...mock.state, currentTransition: name };
      mock.emit();
    },
    setTransitionDuration: async (ms) => {
      mock.state = { ...mock.state, transitionDurationMs: ms };
      mock.emit();
    },
    setInputMute: async (name, muted) => {
      mock.state = {
        ...mock.state,
        audioInputs: mock.state.audioInputs.map((i) => (i.name === name ? { ...i, muted } : i)),
      };
      mock.emit();
    },
    setInputVolume: async (name, volumeMul) => {
      mock.state = {
        ...mock.state,
        audioInputs: mock.state.audioInputs.map((i) =>
          i.name === name ? { ...i, volumeMul } : i,
        ),
      };
      mock.emit();
    },
    dispose: () => {},
    emit: () => {
      for (const l of listeners) l(mock.state);
    },
  };
  return mock;
}

test('ObsModule handles scenes, outputs, transitions, and audio updates', async () => {
  const port = createMockObsPort();
  const mod = new ObsModule(port);
  let updates = 0;
  const unsub = mod.subscribe(() => {
    updates++;
  });

  const openRes = await mod.onOpen();
  assert.equal(openRes.ok, true);

  assert.equal((await mod.executeAction('set_scene', { sceneName: 'Juego' })).ok, true);
  assert.equal(mod.getState().currentScene, 'Juego');

  assert.equal((await mod.executeAction('toggle_stream')).ok, true);
  assert.equal(mod.getState().streaming, true);

  assert.equal((await mod.executeAction('toggle_record')).ok, true);
  assert.equal(mod.getState().recording, true);

  assert.equal((await mod.executeAction('toggle_pause_record')).ok, true);
  assert.equal(mod.getState().recordPaused, true);

  assert.equal((await mod.executeAction('toggle_virtual_cam')).ok, true);
  assert.equal(mod.getState().virtualCamActive, true);

  assert.equal((await mod.executeAction('set_transition', { transitionName: 'Cut' })).ok, true);
  assert.equal(mod.getState().currentTransition, 'Cut');

  assert.equal((await mod.executeAction('set_transition_duration', { durationMs: 500 })).ok, true);
  assert.equal(mod.getState().transitionDurationMs, 500);

  assert.equal((await mod.executeAction('set_input_mute', { inputName: 'Mic', muted: true })).ok, true);
  assert.equal(mod.getState().audioInputs[0]?.muted, true);

  assert.equal(
    (await mod.executeAction('set_input_volume', { inputName: 'Mic', volumeMul: 0.45 })).ok,
    true,
  );
  assert.equal(mod.getState().audioInputs[0]?.volumeMul, 0.45);

  assert.equal((await mod.executeAction('unknown_action')).ok, false);
  assert.equal((await mod.executeAction('set_scene', {})).ok, false);
  assert.ok(updates >= 9);

  unsub();
  mod.dispose();
});
