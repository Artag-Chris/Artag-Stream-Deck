import test from 'node:test';
import assert from 'node:assert/strict';
import type { RunningSteamGame, SteamGame } from '@artag/contracts';
import { SteamModule } from '../src/application/modules/steam/SteamModule.js';
import type { WindowControlPort } from '../src/domain/ports/out/WindowControlPort.js';
import type { SteamLibraryPort } from '../src/domain/ports/out/SteamLibraryPort.js';

function createSteamMocks(steamRunning = true, runningGames: RunningSteamGame[] = []) {
  const calls: string[] = [];
  let activeRunning = [...runningGames];

  const games: SteamGame[] = [
    {
      appId: '730',
      name: 'Counter-Strike 2',
      installDir: 'Counter-Strike Global Offensive',
      libraryPath: 'E:\\SteamLibrary',
      sizeGb: '35.2',
      lastPlayed: 1700000000,
      playtimeMin: 1200,
      headerImage: 'https://cdn.cloudflare.steamstatic.com/steam/apps/730/header.jpg',
      installed: true,
      isRunning: false,
    },
    {
      appId: '1446780',
      name: 'MONSTER HUNTER RISE',
      installDir: '',
      libraryPath: '',
      sizeGb: '',
      lastPlayed: 1690000000,
      playtimeMin: 41890,
      headerImage: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1446780/header.jpg',
      installed: false,
      isRunning: false,
    },
  ];

  const windowControl: WindowControlPort = {
    async focusWindowByTitle(hints) {
      calls.push(`focusTitle:${hints.join(',')}`);
      return true;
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

  const steamLibrary: SteamLibraryPort = {
    async isSteamRunning() {
      return steamRunning;
    },
    async getAccounts() {
      return [
        {
          steamId64: '76561199230362455',
          steam3Id: '1270096727',
          accountName: 'artag888',
          personaName: 'Artag/Chris',
          isActive: true,
        },
        {
          steamId64: '76561198845516239',
          steam3Id: '885250511',
          accountName: 'garrax11',
          personaName: 'AstralX1',
          isActive: false,
        },
      ];
    },
    async getInstalledGames() {
      return games;
    },
    async getFriends() {
      return [
        {
          steamId64: '76561198393795186',
          name: 'Jhonny',
          avatar: 'https://avatars.steamstatic.com/test.jpg',
          status: 'online',
          statusText: 'En línea',
        },
      ];
    },
    async getRunningGames() {
      return activeRunning;
    },
    async switchAccount(accountName) {
      calls.push(`switchAccount:${accountName}`);
    },
    async openFriendChat(steamId64) {
      calls.push(`openFriendChat:${steamId64}`);
    },
    async sendFriendMessage(steamId64, message) {
      calls.push(`sendFriendMessage:${steamId64}:${message}`);
    },
    async launchSteam() {
      calls.push('launchSteam');
    },
    async openSteamUri(uri) {
      calls.push(`uri:${uri}`);
    },
    async launchGame(appId) {
      calls.push(`launchGame:${appId}`);
    },
    async installGame(appId) {
      calls.push(`installGame:${appId}`);
    },
    async closeGame(appId) {
      calls.push(`closeGame:${appId}`);
      const existed = activeRunning.some((g) => g.appId === appId);
      activeRunning = activeRunning.filter((g) => g.appId !== appId);
      return { closed: existed, count: existed ? 1 : 0 };
    },
    async shutdownSteam() {
      calls.push('shutdownSteam');
    },
  };

  return { calls, windowControl, steamLibrary };
}

test('SteamModule launches Steam when closed and loads installed games', async () => {
  const { calls, windowControl, steamLibrary } = createSteamMocks(false);
  const mod = new SteamModule(windowControl, steamLibrary, false);

  const res = await mod.onOpen();
  assert.equal(res.ok, true);
  assert.ok(calls.includes('launchSteam'));
  assert.equal(mod.getState().games.length, 2);
  assert.equal(mod.getState().games[0].appId, '730');

  const installRes = await mod.executeAction('install_game', { appId: '1446780' });
  assert.equal(installRes.ok, true);
  assert.ok(calls.includes('installGame:1446780'));

  const switchRes = await mod.executeAction('switch_account', { accountName: 'garrax11' });
  assert.equal(switchRes.ok, true);
  assert.ok(calls.includes('switchAccount:garrax11'));

  const msgRes = await mod.executeAction('send_friend_message', {
    steamId64: '76561198393795186',
    message: 'Sale partida?',
  });
  assert.equal(msgRes.ok, true);
  assert.ok(calls.includes('sendFriendMessage:76561198393795186:Sale partida?'));
});

test('SteamModule focuses Steam when already running, launches and closes active game', async () => {
  const { calls, windowControl, steamLibrary } = createSteamMocks(true, [
    { appId: '730', name: 'Counter-Strike 2', pid: 1234, processName: 'cs2.exe' },
  ]);
  const mod = new SteamModule(windowControl, steamLibrary, false);

  const openRes = await mod.onOpen();
  assert.equal(openRes.ok, true);
  assert.ok(calls.includes('focusTitle:Steam'));
  assert.equal(mod.getState().games[0].isRunning, true);

  const launchRes = await mod.executeAction('launch_game', { appId: '730' });
  assert.equal(launchRes.ok, true);
  assert.ok(calls.includes('launchGame:730'));

  const closeRes = await mod.executeAction('close_game', { appId: '730' });
  assert.equal(closeRes.ok, true);
  assert.ok(calls.includes('closeGame:730'));
  assert.equal(mod.getState().games[0].isRunning, false);
});
