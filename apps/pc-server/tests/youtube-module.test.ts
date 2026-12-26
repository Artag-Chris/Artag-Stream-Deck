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
  const eventHandlers = new Map<string, Set<(event: string, payload: unknown) => void>>();
  const connectionHandlers = new Set<(connected: boolean) => void>();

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
      if (command === 'switch_tab') {
        const tabId = Number(payload?.tabId);
        return {
          ok: true,
          data: {
            message: 'Cambiado a pestaña de YouTube',
            state: {
              tabOpen: true,
              title: 'Video B',
              playing: true,
              videoId: 'videoB12345',
              currentTime: 42,
            },
            tabs: [
              { tabId, windowId: 1, title: 'Video B', active: true, audible: true },
              { tabId: 111, windowId: 2, title: 'Video A', active: false, audible: false },
            ],
            activeTabId: tabId,
          },
        } as never;
      }
      return { ok: true, data: { message: `${command} ok` } } as never;
    },
    onEvent(channel, handler) {
      let set = eventHandlers.get(channel);
      if (!set) {
        set = new Set();
        eventHandlers.set(channel, set);
      }
      set.add(handler);
      return () => {
        set?.delete(handler);
      };
    },
    onConnectionChange(handler) {
      connectionHandlers.add(handler);
      return () => {
        connectionHandlers.delete(handler);
      };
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

  return {
    calls,
    windowControl,
    browserBridge,
    youtubeSearch,
    telemetry,
    emitYouTubeState(payload: unknown) {
      for (const handler of eventHandlers.get('youtube') || []) handler('state', payload);
    },
    emitConnection(connected: boolean) {
      for (const handler of connectionHandlers) handler(connected);
    },
  };
}

test('DeckOrchestratorService opens YouTube module and focuses tab via bridge', async () => {
  const { calls, windowControl, browserBridge, youtubeSearch, telemetry } = createMocks(true);
  const yt = new YouTubeModule(windowControl, browserBridge, youtubeSearch);
  const orchestrator = new DeckOrchestratorService([yt], telemetry, browserBridge);

  const modules = orchestrator.listModules();
  assert.equal(modules.length, 1);
  assert.equal(modules[0].id, 'youtube');

  const { result } = await orchestrator.openModule('youtube');
  assert.equal(result.ok, true);
  assert.ok(calls.some((c) => c.startsWith('bridge:youtube:ensure_tab')));
  assert.ok(!calls.some((c) => c.startsWith('focusTitle:')));
});

test('YouTubeModule switches selected tab via bridge and updates state', async () => {
  const { calls, windowControl, browserBridge, youtubeSearch, emitYouTubeState } = createMocks(true);
  const yt = new YouTubeModule(windowControl, browserBridge, youtubeSearch);

  emitYouTubeState({
    tabOpen: true,
    playing: true,
    title: 'Video A',
    channel: 'Canal A',
    videoId: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    currentTime: 30,
    duration: 200,
    tabs: [
      { tabId: 111, windowId: 1, title: 'Video A', active: false, audible: true },
      { tabId: 222, windowId: 2, title: 'Video B', active: true, audible: false },
    ],
    activeTabId: 111,
  });
  assert.equal(yt.getState().activeTabId, 111);

  const res = await yt.executeAction('switch_tab', { tabId: 222 });
  assert.equal(res.ok, true);
  assert.ok(calls.some((c) => c.startsWith('bridge:youtube:switch_tab')));
  assert.ok(!calls.some((c) => c.startsWith('focusTitle:')));
  assert.equal(yt.getState().activeTabId, 222);
  assert.equal(yt.getState().title, 'Video B');
  assert.equal(yt.getState().currentTime, 42);
  assert.equal(yt.getState().tabs?.length, 2);
  assert.equal(yt.getState().tabs?.[0].audible, true);
});

test('YouTubeModule clears stale playback state when no tabs remain or bridge disconnects', async () => {
  const { windowControl, browserBridge, youtubeSearch, emitYouTubeState, emitConnection } = createMocks(true);
  const yt = new YouTubeModule(windowControl, browserBridge, youtubeSearch);

  emitYouTubeState({
    tabOpen: true,
    playing: true,
    title: 'Video A',
    channel: 'Canal A',
    videoId: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
    currentTime: 30,
    duration: 200,
    tabs: [{ tabId: 111, windowId: 1, title: 'Video A', active: true, audible: true }],
    activeTabId: 111,
  });
  assert.equal(yt.getState().playing, true);

  emitYouTubeState({ tabOpen: false, tabs: [], activeTabId: null });
  assert.equal(yt.getState().tabOpen, false);
  assert.equal(yt.getState().playing, false);
  assert.equal(yt.getState().title, 'Sin reproducción activa');
  assert.equal(yt.getState().videoId, null);
  assert.equal(yt.getState().thumbnail, '');
  assert.deepEqual(yt.getState().tabs, []);
  assert.equal(yt.getState().activeTabId, null);

  emitYouTubeState({
    tabOpen: true,
    playing: true,
    title: 'Video C',
    videoId: 'abc12345678',
    currentTime: 12,
    tabs: [{ tabId: 333, windowId: 1, title: 'Video C', active: true, audible: true }],
    activeTabId: 333,
  });
  emitConnection(false);
  assert.equal(yt.getState().connected, false);
  assert.equal(yt.getState().playing, false);
  assert.equal(yt.getState().tabOpen, false);
  assert.equal(yt.getState().videoId, null);
  assert.deepEqual(yt.getState().tabs, []);
  assert.equal(yt.getState().activeTabId, null);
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

test('YouTubeModule closes a tab via bridge and clears state when none remain', async () => {
  const { calls, windowControl, browserBridge, youtubeSearch } = createMocks(true);
  const origSend = browserBridge.sendCommand.bind(browserBridge);
  browserBridge.sendCommand = async (target, command, payload) => {
    if (command === 'close_tab') {
      calls.push(`bridge:${target}:${command}:${JSON.stringify(payload || {})}`);
      return {
        ok: true,
        data: {
          message: 'Pestaña cerrada',
          tabs: [],
          activeTabId: null,
          state: null,
        } as any,
      };
    }
    return origSend(target, command, payload);
  };
  const yt = new YouTubeModule(windowControl, browserBridge, youtubeSearch);
  const res = await yt.executeAction('close_tab', { tabId: 111 });
  assert.equal(res.ok, true);
  assert.ok(calls.some((c) => c.startsWith('bridge:youtube:close_tab')));
  assert.equal(yt.getState().tabOpen, false);
  assert.deepEqual(yt.getState().tabs, []);
});

test('YouTubeModule manages shared queue: add, dedupe, move, next, remove and clear', async () => {
  const { calls, windowControl, browserBridge, youtubeSearch } = createMocks(true);
  const yt = new YouTubeModule(windowControl, browserBridge, youtubeSearch);

  await yt.executeAction('queue_add', { videoId: 'vid111', title: 'Video Uno' });
  await yt.executeAction('queue_add', { videoId: 'vid111', title: 'Video Uno Duplicado' });
  await yt.executeAction('queue_add', { videoId: 'vid222', title: 'Video Dos' });
  assert.equal((yt.getState().queue || []).length, 2);

  const secondId = yt.getState().queue![1].id;
  await yt.executeAction('queue_move', { id: secondId, direction: 'up' });
  assert.equal(yt.getState().queue![0].videoId, 'vid222');

  const nextRes = await yt.executeAction('queue_next');
  assert.equal(nextRes.ok, true);
  assert.ok(calls.some((c) => c.includes('play_video') && c.includes('vid222')));
  assert.equal((yt.getState().queue || []).length, 1);

  const remainingId = yt.getState().queue![0].id;
  await yt.executeAction('queue_remove', { id: remainingId });
  assert.equal((yt.getState().queue || []).length, 0);

  await yt.executeAction('queue_add', { videoId: 'vid333', title: 'Video Tres' });
  await yt.executeAction('queue_clear');
  assert.equal((yt.getState().queue || []).length, 0);
});
