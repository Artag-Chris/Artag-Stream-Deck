import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_DAVINCI_STATE, type DaVinciState } from '@artag/contracts';
import { DaVinciModule } from '../src/application/modules/davinci/DaVinciModule.js';
import type { DaVinciPort } from '../src/domain/ports/out/DaVinciPort.js';

function createFakeDaVinci(running = true): DaVinciPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    isInstalled: () => true,
    async getStatus(): Promise<DaVinciState> {
      return {
        ...INITIAL_DAVINCI_STATE,
        installed: true,
        running,
        connected: running,
        updatedAt: Date.now(),
      };
    },
    async launch() {
      calls.push('launch');
      return true;
    },
    async focus() {
      calls.push('focus');
      return running;
    },
    async switchPage(page) {
      calls.push(`page:${page}`);
      return running;
    },
    async transport(action) {
      calls.push(`transport:${action}`);
      return running;
    },
    async editOp(op) {
      calls.push(`edit:${op}`);
      return running;
    },
    async addMarker(color, note) {
      calls.push(`marker:${color}:${note || ''}`);
      return running;
    },
    async startRender() {
      calls.push('render');
      return running;
    },
    async captureStill() {
      calls.push('still');
      return running;
    },
    async openVideosFolder() {
      calls.push('videos');
      return true;
    },
  };
}

describe('DaVinciModule', () => {
  it('switches pages, runs transport/edit ops, adds markers and routes render/still', async () => {
    const port = createFakeDaVinci(true);
    const mod = new DaVinciModule(port);

    assert.equal((await mod.executeAction('switch_page', { page: 'color' })).ok, true);
    assert.equal(mod.getState().currentPage, 'color');

    assert.equal((await mod.executeAction('transport', { action: 'play_pause' })).ok, true);
    assert.equal((await mod.executeAction('edit_op', { op: 'razor' })).ok, true);
    assert.equal(
      (await mod.executeAction('add_marker', { color: 'Blue', note: 'Capítulo YT' })).ok,
      true
    );
    assert.equal(mod.getState().lastMarkerLabel, 'Capítulo YT');

    assert.equal((await mod.executeAction('start_render')).ok, true);
    assert.equal(mod.getState().currentPage, 'deliver');
    assert.equal((await mod.executeAction('capture_still')).ok, true);
    assert.equal(mod.getState().markersLog.length, 1);
    assert.equal((await mod.executeAction('open_videos_folder')).ok, true);
    assert.equal((await mod.executeAction('clear_markers_log')).ok, true);
    assert.equal(mod.getState().markersLog.length, 0);

    assert.deepEqual(port.calls, [
      'page:color',
      'transport:play_pause',
      'edit:razor',
      'marker:Blue:Capítulo YT',
      'render',
      'still',
      'videos',
    ]);
  });

  it('rejects invalid page and unknown actions cleanly', async () => {
    const mod = new DaVinciModule(createFakeDaVinci(true));
    assert.equal((await mod.executeAction('switch_page', { page: 'invalid' })).ok, false);
    assert.equal((await mod.executeAction('nope')).ok, false);
  });

  it('generates structured video briefs for YouTube long and Short vertical formats', async () => {
    const mod = new DaVinciModule(createFakeDaVinci(true));
    const longRes = await mod.executeAction('generate_video_brief', {
      topic: 'Stream Deck casero con Android',
      format: 'youtube_long',
    });
    assert.equal(longRes.ok, true);
    assert.equal(mod.getState().lastVideoBrief?.scenes.length, 6);
    assert.ok(mod.getState().lastVideoBrief?.chaptersText.includes('00:00'));

    const shortRes = await mod.executeAction('generate_video_brief', {
      topic: 'Cámara H.264 gratis para OBS',
      format: 'short_vertical',
    });
    assert.equal(shortRes.ok, true);
    assert.equal(mod.getState().lastVideoBrief?.scenes.length, 4);
    assert.ok(mod.getState().lastVideoBrief?.invideoPrompt.includes('vertical'));
  });
});
