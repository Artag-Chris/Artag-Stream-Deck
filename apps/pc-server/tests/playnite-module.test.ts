import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlayniteModule } from '../src/application/modules/playnite/PlayniteModule.js';
import { GameModsService } from '../src/application/services/GameModsService.js';
import type { PlaynitePort } from '../src/domain/ports/out/PlaynitePort.js';
import type { ModsPort } from '../src/domain/ports/out/ModsPort.js';

function makeMocks() {
  const launched: string[] = [];
  const playnite: PlaynitePort = {
    isInstalled: () => true,
    getLibrarySnapshot: async () => ({
      installed: true,
      running: false,
      libraryExported: true,
      sources: ['Epic', 'Steam'],
      games: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          name: 'Hades',
          source: 'Steam',
          platform: 'PC',
          installed: true,
          installDir: 'C:\\Games\\Hades',
          playtimeMinutes: 120,
          running: false,
        },
        {
          id: '22222222-2222-2222-2222-222222222222',
          name: 'Hollow Knight',
          source: 'Epic',
          platform: 'PC',
          installed: false,
          installDir: '',
          playtimeMinutes: 0,
          running: false,
        },
      ],
    }),
    launchGame: async (id) => {
      launched.push(id);
    },
    openPlaynite: async () => {},
    closeGame: async () => {
      throw new Error('not supported');
    },
  };

  const modsPort: ModsPort = {
    search: async (_source, req) => ({
      results: [
        {
          id: '101',
          source: 'gamebanana',
          name: `Mod para ${req.gameName}`,
          author: 'Author',
          summary: 'Demo',
          imageUrl: '',
          pageUrl: 'https://gamebanana.com/mods/101',
        },
      ],
      resolvedGameName: req.gameName,
    }),
    resolveDownload: async () => ({
      source: 'gamebanana',
      modId: '101',
      name: 'Mod demo',
      downloadUrl: 'https://gamebanana.com/dl/101',
      fileName: 'mod.zip',
    }),
    installMod: async () => {
      throw new Error('should not install uninstalled game');
    },
    listInstalled: async () => [],
    uninstallMod: async () => true,
  };

  return { launched, playnite, modsService: new GameModsService(modsPort) };
}

test('PlayniteModule loads library, launches game, allows preview mods on uninstalled games and blocks install', async () => {
  const { launched, playnite, modsService } = makeMocks();
  const mod = new PlayniteModule(playnite, modsService);

  const openRes = await mod.onOpen();
  assert.equal(openRes.ok, true);
  assert.equal(mod.getState().games.length, 2);

  const launchRes = await mod.executeAction('launch_game', {
    id: '11111111-1111-1111-1111-111111111111',
  });
  assert.equal(launchRes.ok, true);
  assert.deepEqual(launched, ['11111111-1111-1111-1111-111111111111']);

  const searchRes = await mod.executeAction('search_mods', {
    gameKey: 'playnite:22222222-2222-2222-2222-222222222222',
    query: '',
  });
  assert.equal(searchRes.ok, true);
  assert.equal(mod.getState().mods?.search?.results.length, 1);

  const installRes = await mod.executeAction('install_mods', {
    gameKey: 'playnite:22222222-2222-2222-2222-222222222222',
    modIds: ['101'],
  });
  assert.equal(installRes.ok, false);
  assert.match(installRes.error || '', /Instala el juego/i);
});
