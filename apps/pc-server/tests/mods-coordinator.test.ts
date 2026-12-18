import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  InstalledMod,
  ModInstallJob,
  ModsState,
  RecompGame,
  RecompState,
  RunningSteamGame,
  SteamGame,
  SteamState,
} from '@artag/contracts';
import { SteamModule } from '../src/application/modules/steam/SteamModule.js';
import { RecompModule } from '../src/application/modules/recomp/RecompModule.js';
import {
  GameModsService,
  normalizeModId,
  normalizeModSelection,
  sanitizeSearchQuery,
  validateCustomSubdir,
} from '../src/application/services/GameModsService.js';
import type { WindowControlPort } from '../src/domain/ports/out/WindowControlPort.js';
import type { SteamLibraryPort } from '../src/domain/ports/out/SteamLibraryPort.js';
import type { RecompLauncherPort } from '../src/domain/ports/out/RecompLauncherPort.js';
import type {
  ModDownloadInfo,
  ModGameContext,
  ModInstallOptions,
  ModInstallProgress,
  ModsPort,
  ModSearchOutcome,
  ModSearchQuery,
} from '../src/domain/ports/out/ModsPort.js';

function createFakeModsPort() {
  const calls: string[] = [];
  const installed = new Map<string, InstalledMod[]>();
  let failInstall = false;
  const progressSteps: ModInstallProgress[] = [
    { status: 'resolving', progress: 0, message: 'Resolviendo archivo...' },
    { status: 'downloading', progress: 50, message: 'Descargando... 50%' },
    { status: 'extracting', progress: 100, message: 'Extrayendo archivos...' },
  ];

  const port: ModsPort = {
    async search(source, params: ModSearchQuery): Promise<ModSearchOutcome> {
      calls.push(
        `search:${source}:${params.gameName}:${params.query}:${(params.aliases || []).join('|')}`
      );
      return {
        results: [
          {
            id: '101',
            source,
            name: 'Randomizer',
            author: 'ZeldaFan',
            summary: 'Randomiza el juego',
            imageUrl: 'https://images.gamebanana.com/test.jpg',
            pageUrl: 'https://gamebanana.com/mods/101',
            downloads: 1200,
            likes: 15,
            version: '2.1',
          },
          {
            id: '102',
            source,
            name: 'HD Textures',
            author: 'Link',
            summary: 'Texturas en HD',
            imageUrl: '',
            pageUrl: 'https://gamebanana.com/mods/102',
          },
        ],
        resolvedGameId: '24774',
        resolvedGameName: params.gameName,
      };
    },
    async resolveDownload(source, modId): Promise<ModDownloadInfo> {
      calls.push(`resolve:${source}:${modId}`);
      return {
        source,
        modId,
        name: modId === '101' ? 'Randomizer' : `Mod ${modId}`,
        author: 'ZeldaFan',
        version: '2.1',
        fileName: `mod-${modId}.zip`,
        downloadUrl: `https://gamebanana.com/dl/${modId}`,
      };
    },
    async installMod(
      game: ModGameContext,
      download: ModDownloadInfo,
      options: ModInstallOptions,
      onProgress?: (progress: ModInstallProgress) => void
    ): Promise<InstalledMod> {
      calls.push(
        `install:${game.gameKey}:${download.modId}:${options.targetMode}:${options.customSubdir ?? ''}`
      );
      for (const step of progressSteps) {
        onProgress?.(step);
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      if (failInstall) throw new Error('fallo simulado de instalación');
      const mod: InstalledMod = {
        id: `${download.source}:${download.modId}`,
        source: download.source,
        modId: download.modId,
        name: download.name,
        author: download.author,
        version: download.version,
        fileName: download.fileName,
        installedAt: Date.now(),
        targetDir: game.modsDir,
        gameKey: game.gameKey,
      };
      const list = installed.get(game.gameKey) || [];
      installed.set(game.gameKey, [mod, ...list.filter((m) => m.id !== mod.id)]);
      return mod;
    },
    async listInstalled(gameKey: string): Promise<InstalledMod[]> {
      calls.push(`list:${gameKey}`);
      return (installed.get(gameKey) || []).slice();
    },
    async uninstallMod(gameKey: string, installedId: string): Promise<boolean> {
      calls.push(`uninstall:${gameKey}:${installedId}`);
      const list = installed.get(gameKey) || [];
      const next = list.filter((m) => m.id !== installedId);
      installed.set(gameKey, next);
      return next.length !== list.length;
    },
  };

  return {
    port,
    calls,
    setFailInstall(value: boolean) {
      failInstall = value;
    },
  };
}

function createWindowControl(): WindowControlPort {
  return {
    async focusWindowByTitle() {
      return true;
    },
    async focusWindowByProcess() {
      return true;
    },
    async openUrl() {},
    async sendMediaKey() {},
    dispose() {},
  };
}

function createSteamLibrary(): SteamLibraryPort {
  const games: SteamGame[] = [
    {
      appId: '39150',
      name: 'FINAL FANTASY VIII',
      installDir: 'FINAL FANTASY VIII',
      libraryPath: 'E:\\SteamLibrary',
      sizeGb: '4.0',
      lastPlayed: 1700000000,
      playtimeMin: 600,
      headerImage: 'https://cdn.cloudflare.steamstatic.com/steam/apps/39150/header.jpg',
      installed: true,
      isRunning: false,
    },
    {
      appId: '1446780',
      name: 'MONSTER HUNTER RISE',
      installDir: '',
      libraryPath: '',
      sizeGb: '',
      lastPlayed: 0,
      playtimeMin: 0,
      headerImage: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1446780/header.jpg',
      installed: false,
      isRunning: false,
    },
  ];
  return {
    async isSteamRunning() {
      return true;
    },
    async getAccounts() {
      return [];
    },
    async getInstalledGames() {
      return games;
    },
    async getFriends() {
      return [];
    },
    async getRunningGames(): Promise<RunningSteamGame[]> {
      return [];
    },
    async switchAccount() {},
    async openFriendChat() {},
    async sendFriendMessage() {},
    async launchSteam() {},
    async openSteamUri() {},
    async launchGame() {},
    async installGame() {},
    async closeGame() {
      return { closed: false, count: 0 };
    },
    async shutdownSteam() {},
  };
}

function createRecompPort(): RecompLauncherPort {
  const recompGame: RecompGame = {
    id: 'dusklight',
    name: 'Dusklight',
    gameTitle: 'The Legend of Zelda: Twilight Princess',
    origin: 'GC',
    version: '1.0',
    coverImage: '',
    installPath: 'E:\\Juegos\\dusklight',
    exePath: 'E:\\Juegos\\dusklight\\dusklight.exe',
    launchArgs: [],
    sizeMb: 1500,
    playedMins: 25,
    lastPlayed: 0,
    installed: true,
    isRunning: false,
    hasModsFolder: true,
    hasSavesFolder: true,
  };
  return {
    async isLauncherRunning() {
      return true;
    },
    async getProfile() {
      return { loggedIn: true, username: 'tester' };
    },
    async getLibraryAndCatalog() {
      return { installed: [recompGame], catalog: [] };
    },
    async getRunningGames() {
      return [];
    },
    async launchLauncher() {},
    async shutdownLauncher() {},
    async launchGame() {},
    async closeGame() {
      return { closed: true, count: 1 };
    },
    async openFolder() {},
    getDefaultGamesFolder() {
      return 'E:\\Juegos';
    },
    getSavesRootFolder() {
      return 'E:\\Saves';
    },
  };
}

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('GameModsService validates inputs and sanitizes queries', async () => {
  const fake = createFakeModsPort();
  const service = new GameModsService(fake.port);
  const game: ModGameContext = {
    gameKey: 'steam:39150',
    gameId: '39150',
    gameName: 'Test Game',
    gameDir: 'E:\\SteamLibrary\\steamapps\\common\\Test Game',
    modsDir: 'E:\\SteamLibrary\\steamapps\\common\\Test Game\\mods',
    platform: 'steam',
  };

  await assert.rejects(
    () => service.install(game, 'gamebanana', '../evil', { targetMode: 'mods' }),
    /ID de mod inválido/
  );
  await assert.rejects(
    () => service.search(game, 'nexus' as never, 'algo'),
    /no soportada/
  );
  await assert.rejects(
    () => service.install(game, 'gamebanana', '101', { targetMode: 'custom', customSubdir: '..\\evil' }),
    /\.\./
  );

  assert.equal(sanitizeSearchQuery('  hola    mundo  '), 'hola mundo');
  assert.equal(validateCustomSubdir('mods/Extras/'), 'mods\\Extras');
  assert.throws(() => validateCustomSubdir('C:\\Windows'), /relativa/);
  assert.throws(() => validateCustomSubdir('CON'), /reservado/);
  assert.throws(() => validateCustomSubdir('folder.'), /punto o espacio/);

  const res = await service.search(game, 'gamebanana', '  hd   textures ');
  assert.equal(res.results.length, 2);
  assert.ok(fake.calls.includes('search:gamebanana:Test Game:hd textures:'));

  const installed = await service.install(game, 'gamebanana', '101', { targetMode: 'mods' });
  assert.equal(installed.id, 'gamebanana:101');
  assert.equal(installed.targetDir, game.modsDir);
  assert.deepEqual(await service.listInstalled(game.gameKey), [installed]);
  assert.equal(await service.uninstall(game.gameKey, 'gamebanana:101'), true);
  assert.deepEqual(await service.listInstalled(game.gameKey), []);
});

test('GameModsService supports direct URLs with long IDs and module installs them', async () => {
  const fake = createFakeModsPort();
  const service = new GameModsService(fake.port);
  const game: ModGameContext = {
    gameKey: 'steam:39150',
    gameId: '39150',
    gameName: 'Test Game',
    gameDir: 'E:\\SteamLibrary\\steamapps\\common\\Test Game',
    modsDir: 'E:\\SteamLibrary\\steamapps\\common\\Test Game\\mods',
    platform: 'steam',
  };
  const url = `https://example.com/mods/MyCoolMod_v1.2.zip?download=1&ref=${'a'.repeat(160)}`;

  const outcome = await service.search(game, 'direct', `  ${url}  `);
  assert.equal(outcome.results.length, 2);
  assert.equal(outcome.results[0].source, 'direct');
  assert.ok(fake.calls.includes(`search:direct:Test Game:${url}:`));

  const directId = `u_${Buffer.from(url, 'utf8').toString('base64url')}`;
  assert.ok(directId.length > 64);
  assert.equal(normalizeModId(directId, 'gamebanana'), null);
  assert.equal(normalizeModId(directId, 'direct'), directId);
  const selection = normalizeModSelection([{ source: 'direct', modId: directId }]);
  assert.deepEqual(selection, [{ source: 'direct', modId: directId }]);

  const mod = new SteamModule(createWindowControl(), createSteamLibrary(), false, service);
  await mod.onOpen();
  const installRes = await mod.executeAction('install_mods', {
    gameKey: 'steam:39150',
    mods: [{ source: 'direct', modId: directId, name: 'MyCoolMod' }],
    targetMode: 'mods',
  });
  assert.equal(installRes.ok, true);
  await waitFor(() =>
    Boolean(
      mod
        .getState()
        .mods?.installs.find((j) => j.id === `direct:${directId}` && j.status === 'installed')
    )
  );
  assert.ok(fake.calls.includes(`resolve:direct:${directId}`));
  assert.ok(fake.calls.includes(`install:steam:39150:${directId}:mods:`));
  assert.ok(mod.getState().mods?.installed.some((m) => m.id === `direct:${directId}`));
});

test('SteamModule searches, installs, reports progress and uninstalls mods', async () => {
  const fake = createFakeModsPort();
  const service = new GameModsService(fake.port);
  const mod = new SteamModule(createWindowControl(), createSteamLibrary(), false, service);
  await mod.onOpen();

  const seenJobs: ModInstallJob[] = [];
  mod.subscribe((state) => {
    const mods = (state as SteamState).mods;
    if (mods) for (const job of mods.installs) seenJobs.push({ ...job });
  });

  const searchRes = await mod.executeAction('search_mods', {
    appId: '39150',
    query: '  randomizer  ',
  });
  assert.equal(searchRes.ok, true);
  let mods = mod.getState().mods as ModsState;
  assert.equal(mods.gameKey, 'steam:39150');
  assert.equal(mods.search?.status, 'done');
  assert.equal(mods.search?.query, 'randomizer');
  assert.equal(mods.search?.results.length, 2);
  assert.equal(mods.search?.resolvedGameName, 'FINAL FANTASY VIII');
  assert.ok(fake.calls.includes('search:gamebanana:FINAL FANTASY VIII:randomizer:'));

  const installRes = await mod.executeAction('install_mods', {
    gameKey: 'steam:39150',
    mods: [
      { source: 'gamebanana', modId: '101', name: 'Randomizer' },
      { source: 'gamebanana', modId: '102' },
    ],
    targetMode: 'mods',
  });
  assert.equal(installRes.ok, true);
  assert.match(installRes.message || '', /Instalando 2 mods/);

  await waitFor(() => {
    const current = mod.getState().mods;
    return Boolean(
      current &&
        current.installs.length === 2 &&
        current.installs.every((job) => job.status === 'installed') &&
        current.installed.length === 2
    );
  });

  mods = mod.getState().mods as ModsState;
  assert.deepEqual(
    mods.installed.map((m) => m.id).sort(),
    ['gamebanana:101', 'gamebanana:102']
  );
  assert.ok(fake.calls.includes('install:steam:39150:101:mods:'));
  assert.ok(fake.calls.includes('install:steam:39150:102:mods:'));
  assert.ok(seenJobs.some((job) => job.status === 'downloading' && job.progress === 50));

  const dupRes = await mod.executeAction('install_mods', {
    gameKey: 'steam:39150',
    mods: [{ source: 'gamebanana', modId: '101' }],
    targetMode: 'mods',
  });
  assert.equal(dupRes.ok, true);
  await waitFor(() =>
    Boolean(mod.getState().mods?.installs.find((j) => j.id === 'gamebanana:101')?.status === 'installed')
  );

  const uninstallRes = await mod.executeAction('uninstall_mod', {
    gameKey: 'steam:39150',
    installedId: 'gamebanana:101',
  });
  assert.equal(uninstallRes.ok, true);
  mods = mod.getState().mods as ModsState;
  assert.deepEqual(mods.installed.map((m) => m.id), ['gamebanana:102']);
  assert.ok(fake.calls.includes('uninstall:steam:39150:gamebanana:101'));

  const badRes = await mod.executeAction('install_mods', {
    gameKey: 'steam:39150',
    mods: [{ source: 'gamebanana', modId: '../evil' }],
  });
  assert.equal(badRes.ok, false);

  const unknownRes = await mod.executeAction('search_mods', { appId: '999999' });
  assert.equal(unknownRes.ok, false);
});

test('RecompModule resolves Recomp game titles, validates custom subfolder and reports errors', async () => {
  const fake = createFakeModsPort();
  const service = new GameModsService(fake.port);
  const mod = new RecompModule(createWindowControl(), createRecompPort(), false, service);
  await mod.onOpen();

  const searchRes = await mod.executeAction('search_mods', {
    id: 'dusklight',
    query: 'hd',
  });
  assert.equal(searchRes.ok, true);
  let state = mod.getState() as RecompState;
  assert.equal(state.mods?.gameKey, 'recomp:dusklight');
  assert.equal(state.mods?.gameName, 'The Legend of Zelda: Twilight Princess');
  assert.ok(
    fake.calls.includes(
      'search:gamebanana:The Legend of Zelda: Twilight Princess:hd:Dusklight|The Legend of Zelda: Twilight Princess'
    )
  );

  const badCustom = await mod.executeAction('install_mods', {
    gameKey: 'recomp:dusklight',
    mods: [{ source: 'gamebanana', modId: '101' }],
    targetMode: 'custom',
    customSubdir: '..\\fuera',
  });
  assert.equal(badCustom.ok, false);
  assert.equal(
    fake.calls.some((c) => c.startsWith('install:')),
    false
  );

  const installRes = await mod.executeAction('install_mods', {
    gameKey: 'recomp:dusklight',
    mods: [{ source: 'gamebanana', modId: '101' }],
    targetMode: 'custom',
    customSubdir: 'mods/Extras',
  });
  assert.equal(installRes.ok, true);
  await waitFor(() =>
    Boolean(mod.getState().mods?.installs.find((j) => j.id === 'gamebanana:101')?.status === 'installed')
  );
  assert.ok(fake.calls.includes('install:recomp:dusklight:101:custom:mods\\Extras'));
  assert.ok(mod.getState().mods?.installed.some((m) => m.id === 'gamebanana:101'));

  fake.setFailInstall(true);
  const failRes = await mod.executeAction('install_mods', {
    gameKey: 'recomp:dusklight',
    mods: [{ source: 'gamebanana', modId: '102' }],
    targetMode: 'mods',
  });
  assert.equal(failRes.ok, true);
  await waitFor(() =>
    Boolean(mod.getState().mods?.installs.find((j) => j.id === 'gamebanana:102')?.status === 'error')
  );
  const failedJob = mod.getState().mods?.installs.find((j) => j.id === 'gamebanana:102');
  assert.equal(failedJob?.status, 'error');
  assert.match(failedJob?.message || '', /fallo simulado/);
  assert.equal(
    mod.getState().mods?.installed.some((m) => m.id === 'gamebanana:102'),
    false
  );

  const stillThere = await mod.executeAction('uninstall_mod', {
    gameKey: 'recomp:dusklight',
    installedId: 'gamebanana:999',
  });
  assert.equal(stillThere.ok, false);
});
