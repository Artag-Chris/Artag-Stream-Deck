import test from 'node:test';
import assert from 'node:assert/strict';
import type { RecompGame, RunningRecompGame } from '@artag/contracts';
import { RecompModule } from '../src/application/modules/recomp/RecompModule.js';
import type { WindowControlPort } from '../src/domain/ports/out/WindowControlPort.js';
import type { RecompLauncherPort } from '../src/domain/ports/out/RecompLauncherPort.js';

function createRecompMocks(launcherRunning = true, runningGames: RunningRecompGame[] = []) {
  const calls: string[] = [];
  let activeRunning = [...runningGames];

  const installed: RecompGame[] = [
    {
      id: 'dusklight',
      name: 'Dusklight',
      gameTitle: 'Twilight Princess',
      origin: 'GC',
      version: '2.0.3',
      coverImage: 'https://recompstore.com/media/dusklight.jpg',
      installPath: 'E:\\Juegos\\dusklight',
      exePath: 'E:\\Juegos\\dusklight\\dusklight.exe',
      launchArgs: [],
      sizeMb: 53,
      playedMins: 12,
      lastPlayed: 1796649719,
      installed: true,
      isRunning: false,
      hasModsFolder: true,
      hasSavesFolder: false,
    },
  ];

  const catalog: RecompGame[] = [
    {
      id: 'zelda64recomp',
      name: 'Zelda 64: Recompiled',
      gameTitle: "Majora's Mask",
      origin: 'N64',
      version: '1.2.2',
      coverImage: 'https://recompstore.com/media/zelda64.jpg',
      installPath: '',
      exePath: '',
      launchArgs: [],
      sizeMb: 0,
      playedMins: 0,
      lastPlayed: 0,
      installed: false,
      isRunning: false,
      hasModsFolder: false,
      hasSavesFolder: false,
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

  const recompPort: RecompLauncherPort = {
    async isLauncherRunning() {
      return launcherRunning;
    },
    async getProfile() {
      return { loggedIn: true, username: 'artag', subtitle: 'Perfil local' };
    },
    async getLibraryAndCatalog() {
      return { installed, catalog };
    },
    async getRunningGames() {
      return activeRunning;
    },
    async launchLauncher() {
      calls.push('launchLauncher');
    },
    async shutdownLauncher() {
      calls.push('shutdownLauncher');
    },
    async launchGame(game) {
      calls.push(`launchGame:${game.id}`);
    },
    async closeGame(game) {
      calls.push(`closeGame:${game.id}`);
      const existed = activeRunning.some((g) => g.id === game.id);
      activeRunning = activeRunning.filter((g) => g.id !== game.id);
      return { closed: existed, count: existed ? 1 : 0 };
    },
    async openFolder(folder) {
      calls.push(`openFolder:${folder}`);
    },
    getDefaultGamesFolder: () => 'E:\\Juegos',
    getSavesRootFolder: () => 'C:\\Saves',
  };

  return { calls, windowControl, recompPort };
}

test('RecompModule opens launcher when closed and loads profile, installed games, and catalog', async () => {
  const { calls, windowControl, recompPort } = createRecompMocks(false);
  const mod = new RecompModule(windowControl, recompPort, false);

  const res = await mod.onOpen();
  assert.equal(res.ok, true);
  assert.ok(calls.includes('launchLauncher'));
  assert.equal(mod.getState().profile.username, 'artag');
  assert.equal(mod.getState().installedGames.length, 1);
  assert.equal(mod.getState().catalogGames.length, 1);
});

test('RecompModule launches and closes running game and opens mods folder', async () => {
  const { calls, windowControl, recompPort } = createRecompMocks(true, [
    { id: 'dusklight', name: 'Dusklight', pid: 4321, processName: 'dusklight.exe' },
  ]);
  const mod = new RecompModule(windowControl, recompPort, false);

  await mod.onOpen();
  assert.equal(mod.getState().installedGames[0].isRunning, true);

  const launchRes = await mod.executeAction('launch_game', { id: 'dusklight' });
  assert.equal(launchRes.ok, true);
  assert.ok(calls.includes('launchGame:dusklight'));

  const modsRes = await mod.executeAction('open_mods', { id: 'dusklight' });
  assert.equal(modsRes.ok, true);
  assert.ok(calls.includes('openFolder:E:\\Juegos\\dusklight\\mods'));

  const closeRes = await mod.executeAction('close_game', { id: 'dusklight' });
  assert.equal(closeRes.ok, true);
  assert.equal(mod.getState().installedGames[0].isRunning, false);
});
