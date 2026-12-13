import test from 'node:test';
import assert from 'node:assert/strict';
import type { YouTubeVideoResult } from '@artag/contracts';
import { YouTubeModule } from '../src/application/modules/youtube/YouTubeModule.js';
import { DeckOrchestratorService } from '../src/application/services/DeckOrchestratorService.js';
import type { WindowControlPort } from '../src/domain/ports/out/WindowControlPort.js';
import type { BrowserBridgePort } from '../src/domain/ports/out/BrowserBridgePort.js';
import type { YouTubeSearchPort } from '../src/domain/ports/out/YouTubeSearchPort.js';
import type { TelemetryPort } from '../src/domain/ports/out/TelemetryPort.js';

function createMocks(bridgeConnected = true) {
  const calls: string[] = [];

  const windowControl: WindowControlPort = {
    async focusWindowByTitle(hints) {
      calls.push(`focusTitle:${hints.join(',')}`);
      return hints.includes('YouTube');
    },
    async focusWindowByProcess(procs) {
      calls.push(`focusProc:${procs.join(',')}`);
      return true;
    },
    async openUrl(url) {
      calls.push(`openUrl:${url}`);
    },
    async sendMediaKey(key) {
      calls.push(`mediaKey:${key}`);
    },
    dispose() {},
  };

  const browserBridge: BrowserBridgePort = {
    isConnected: () => bridgeConnected,
    async sendCommand(target, command, payload) {
      calls.push(`bridge:${target}:${command}:${JSON.stringify(payload ?? {})}`);
      if (command === 'ensure_tab') {
        return {
          ok: true,
          data: { created: false, state: { title: 'Video Demo', playing: true, volume: 80 } },
        } as never;
      }
      return { ok: true, data: { message: `${command} ok` } } as never;
    },
    onEvent() {
      return () => {};
    },
    onConnectionChange() {
      return () => {};
    },
  };

  const searchResults: YouTubeVideoResult[] = [
    {
      videoId: 'dQw4w9WgXcQ',
      title: 'Test Video',
      channel: 'Test Channel',
      duration: '3:32',
      thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    },
  ];

  const youtubeSearch: YouTubeSearchPort = {
    async search(query) {
      calls.push(`search:${query}`);
      return searchResults;
    },
  };

  const telemetry: TelemetryPort = {
    getSnapshot(connected) {
      return {
        cpu: 12,
        ramPercent: 45,
        ramUsedGb: '7.2',
        ramTotalGb: '16.0',
        hostname: 'TEST-PC',
        ip: '192.168.80.11',
        uptimeMin: 120,
        bridgeConnected: connected,
      };
    },
    dispose() {},
  };

  return { calls, windowControl, browserBridge, youtubeSearch, telemetry };
}

test('DeckOrchestratorService opens YouTube module and focuses window via bridge', async () => {
  const { calls, windowControl, browserBridge, youtubeSearch, telemetry } = createMocks(true);
  const yt = new YouTubeModule(windowControl, browserBridge, youtubeSearch);
  const orchestrator = new DeckOrchestratorService([yt], telemetry, browserBridge);

  const modules = orchestrator.listModules();
  assert.equal(modules.length, 1);
  assert.equal(modules[0].id, 'youtube');

  const { result } = await orchestrator.openModule('youtube');
  assert.equal(result.ok, true);
  assert.ok(calls.some((c) => c.startsWith('bridge:youtube:ensure_tab')));
  assert.ok(calls.some((c) => c.startsWith('focusTitle:YouTube')));
});

test('YouTubeModule searches videos and plays selected video', async () => {
  const { calls, windowControl, browserBridge, youtubeSearch } = createMocks(true);
  const yt = new YouTubeModule(windowControl, browserBridge, youtubeSearch);

  const searchRes = await yt.executeAction('search', { query: 'lofi beats' });
  assert.equal(searchRes.ok, true);
  assert.equal(yt.getState().searchResults.length, 1);
  assert.equal(yt.getState().searchQuery, 'lofi beats');

  const playRes = await yt.executeAction('play_video', { videoId: 'dQw4w9WgXcQ' });
  assert.equal(playRes.ok, true);
  assert.ok(calls.some((c) => c.includes('bridge:youtube:play_video')));
});

test('YouTubeModule falls back to Windows media keys when bridge is offline', async () => {
  const { calls, windowControl, browserBridge, youtubeSearch } = createMocks(false);
  const yt = new YouTubeModule(windowControl, browserBridge, youtubeSearch);

  const res = await yt.executeAction('play_pause');
  assert.equal(res.ok, true);
  assert.ok(calls.includes('mediaKey:play_pause'));
});
