import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { LocalModsAdapter } from '../src/infrastructure/adapters/out/mods/LocalModsAdapter.js';
import type {
  ModDownloadInfo,
  ModGameContext,
  ModInstallProgress,
} from '../src/domain/ports/out/ModsPort.js';

interface TestEnv {
  root: string;
  gameDir: string;
  modsDir: string;
  adapter: LocalModsAdapter;
  game: ModGameContext;
}

function createEnv(platform: 'steam' | 'recomp' = 'steam'): TestEnv {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artag-mods-test-'));
  const gameDir = path.join(root, 'game');
  const modsDir = path.join(gameDir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });
  const adapter = new LocalModsAdapter({
    manifestPath: path.join(root, 'data', 'mods.json'),
    cacheRoot: path.join(root, 'cache'),
    backupsRoot: path.join(root, 'backups'),
  });
  const game: ModGameContext = {
    gameKey: `${platform}:game1`,
    gameId: 'game1',
    gameName: 'Test Game',
    gameDir,
    modsDir,
    platform,
  };
  return { root, gameDir, modsDir, adapter, game };
}

function cleanup(env: TestEnv): void {
  try {
    fs.rmSync(env.root, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

function makeZip(entries: Array<[string, string | Buffer]>): Buffer {
  const zip = new AdmZip();
  for (const [name, content] of entries) {
    zip.addFile(name, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'));
  }
  return zip.toBuffer();
}

function makeZipSlip(): Buffer {
  const zip = new AdmZip();
  zip.addFile('xx/evil.txt', Buffer.from('bad', 'utf8'));
  const raw = zip.toBuffer();
  // AdmZip sanea '..' al crear entradas: parcheamos el nombre en el binario (misma longitud)
  return Buffer.from(raw.toString('latin1').split('xx/evil.txt').join('../evil.txt'), 'latin1');
}

function makeDownload(fileName: string, modId = '101'): ModDownloadInfo {
  return {
    source: 'gamebanana',
    modId,
    name: 'Test Mod',
    author: 'Tester',
    version: '1.0',
    fileName,
    downloadUrl: `https://gamebanana.com/dl/${modId}`,
  };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function bufferResponse(body: Buffer): Response {
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-length': String(body.length),
    },
  });
}

async function withMockFetch<T>(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  fn: () => Promise<T>
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    let url = '';
    if (typeof input === 'string') url = input;
    else if (input instanceof URL) url = input.toString();
    else if (input && typeof input === 'object' && 'url' in input) {
      url = String((input as { url: unknown }).url);
    }
    return handler(url, init);
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test('LocalModsAdapter installs a zip with progress, backs up overwritten files and uninstalls cleanly', async () => {
  const env = createEnv('steam');
  try {
    fs.mkdirSync(path.join(env.modsDir, 'MyMod'), { recursive: true });
    fs.writeFileSync(path.join(env.modsDir, 'MyMod', 'readme.txt'), 'contenido original', 'utf8');

    const zip = makeZip([
      ['MyMod/readme.txt', 'contenido nuevo'],
      ['MyMod/plugins/a.dll', 'binario'],
    ]);
    const progress: ModInstallProgress[] = [];

    await withMockFetch(
      async (url) => {
        if (url === 'https://gamebanana.com/dl/101') {
          // Simula redirección real de GameBanana a files.gamebanana.com
          return new Response(null, {
            status: 302,
            headers: { location: 'https://files.gamebanana.com/mods/test.zip' },
          });
        }
        if (url === 'https://files.gamebanana.com/mods/test.zip') return bufferResponse(zip);
        throw new Error(`URL inesperada: ${url}`);
      },
      () =>
        env.adapter.installMod(
          env.game,
          makeDownload('testmod.zip'),
          { targetMode: 'auto' },
          (p) => progress.push(p)
        )
    );

    assert.equal(
      fs.readFileSync(path.join(env.modsDir, 'MyMod', 'readme.txt'), 'utf8'),
      'contenido nuevo'
    );
    assert.equal(
      fs.readFileSync(path.join(env.modsDir, 'MyMod', 'plugins', 'a.dll'), 'utf8'),
      'binario'
    );
    assert.equal(progress[0]?.status, 'resolving');
    assert.ok(progress.some((p) => p.status === 'downloading'));
    assert.ok(progress.some((p) => p.status === 'extracting'));

    const installed = await env.adapter.listInstalled(env.game.gameKey);
    assert.equal(installed.length, 1);
    assert.equal(installed[0].id, 'gamebanana:101');
    assert.equal(installed[0].targetDir, env.modsDir);
    assert.equal(installed[0].fileName, 'testmod.zip');
    assert.equal(installed[0].name, 'Test Mod');

    const removed = await env.adapter.uninstallMod(env.game.gameKey, 'gamebanana:101');
    assert.equal(removed, true);
    assert.equal(
      fs.readFileSync(path.join(env.modsDir, 'MyMod', 'readme.txt'), 'utf8'),
      'contenido original'
    );
    assert.equal(fs.existsSync(path.join(env.modsDir, 'MyMod', 'plugins', 'a.dll')), false);
    assert.equal(fs.existsSync(path.join(env.modsDir, 'MyMod', 'plugins')), false);
    assert.equal((await env.adapter.listInstalled(env.game.gameKey)).length, 0);
    assert.equal(await env.adapter.uninstallMod(env.game.gameKey, 'gamebanana:101'), false);
  } finally {
    cleanup(env);
  }
});

test('LocalModsAdapter handles Recomp mods/ prefix, root markers, custom subfolder and single files', async () => {
  const recomp = createEnv('recomp');
  try {
    const zip = makeZip([
      ['mods/randomizer.dusk/main.lua', '-- randomizer'],
      ['mods/luau_runtime.dusk/init.lua', '-- runtime'],
    ]);
    await withMockFetch(
      () => bufferResponse(zip),
      () =>
        recomp.adapter.installMod(recomp.game, makeDownload('randomizer.zip'), {
          targetMode: 'auto',
        })
    );
    assert.equal(
      fs.readFileSync(path.join(recomp.modsDir, 'randomizer.dusk', 'main.lua'), 'utf8'),
      '-- randomizer'
    );
    assert.equal(
      fs.readFileSync(path.join(recomp.modsDir, 'luau_runtime.dusk', 'init.lua'), 'utf8'),
      '-- runtime'
    );
    assert.equal(fs.existsSync(path.join(recomp.modsDir, 'mods')), false);
    await recomp.adapter.uninstallMod(recomp.game.gameKey, 'gamebanana:101');
    assert.equal(fs.existsSync(path.join(recomp.modsDir, 'randomizer.dusk')), false);

    const single = Buffer.from('print("hola")', 'utf8');
    await withMockFetch(
      () => bufferResponse(single),
      () =>
        recomp.adapter.installMod(recomp.game, makeDownload('plugin.dusk', '103'), {
          targetMode: 'auto',
        })
    );
    assert.equal(
      fs.readFileSync(path.join(recomp.modsDir, 'plugin.dusk'), 'utf8'),
      'print("hola")'
    );
  } finally {
    cleanup(recomp);
  }

  const steam = createEnv('steam');
  try {
    const rootZip = makeZip([
      ['BepInEx/plugins/Thing.dll', 'dll'],
      ['config.ini', 'a=1'],
    ]);
    const installedRoot = await withMockFetch(
      () => bufferResponse(rootZip),
      () =>
        steam.adapter.installMod(steam.game, makeDownload('bepinex-mod.zip'), {
          targetMode: 'auto',
        })
    );
    assert.equal(installedRoot.targetDir, steam.gameDir);
    assert.equal(
      fs.readFileSync(path.join(steam.gameDir, 'BepInEx', 'plugins', 'Thing.dll'), 'utf8'),
      'dll'
    );
    assert.equal(fs.readFileSync(path.join(steam.gameDir, 'config.ini'), 'utf8'), 'a=1');
    await steam.adapter.uninstallMod(steam.game.gameKey, 'gamebanana:101');
    assert.equal(fs.existsSync(path.join(steam.gameDir, 'BepInEx')), false);
    assert.equal(fs.existsSync(path.join(steam.gameDir, 'config.ini')), false);

    const customZip = makeZip([['Extra/readme.txt', 'extra']]);
    await withMockFetch(
      () => bufferResponse(customZip),
      () =>
        steam.adapter.installMod(steam.game, makeDownload('custom.zip', '104'), {
          targetMode: 'custom',
          customSubdir: 'MyMods/Extras',
        })
    );
    assert.equal(
      fs.readFileSync(
        path.join(steam.gameDir, 'MyMods', 'Extras', 'Extra', 'readme.txt'),
        'utf8'
      ),
      'extra'
    );

    await assert.rejects(
      () =>
        withMockFetch(
          () => bufferResponse(customZip),
          () =>
            steam.adapter.installMod(steam.game, makeDownload('bad.zip', '105'), {
              targetMode: 'custom',
              customSubdir: '..\\evil',
            })
        ),
      /\.\./
    );
    await assert.rejects(
      () =>
        withMockFetch(
          () => bufferResponse(customZip),
          () =>
            steam.adapter.installMod(steam.game, makeDownload('bad2.zip', '106'), {
              targetMode: 'custom',
              customSubdir: 'C:\\Temp',
            })
        ),
      /relativa/
    );
    assert.equal(fs.existsSync(path.join(steam.root, 'evil', 'Extra', 'readme.txt')), false);
  } finally {
    cleanup(steam);
  }
});

test('LocalModsAdapter rejects ZIP path traversal before writing any file', async () => {
  const env = createEnv('steam');
  try {
    const badZip = makeZipSlip();
    await assert.rejects(
      () =>
        withMockFetch(
          () => bufferResponse(badZip),
          () =>
            env.adapter.installMod(env.game, makeDownload('evil.zip'), { targetMode: 'auto' })
        ),
      /Ruta insegura dentro del ZIP/
    );
    assert.equal(fs.existsSync(path.join(env.root, 'evil.txt')), false);
    assert.equal(fs.existsSync(path.join(env.gameDir, 'evil.txt')), false);
    assert.equal(fs.existsSync(path.join(env.modsDir, 'evil.txt')), false);
    assert.equal((await env.adapter.listInstalled(env.game.gameKey)).length, 0);
  } finally {
    cleanup(env);
  }
});

test('LocalModsAdapter handles direct HTTPS URLs with validation, redirects, install and uninstall', async () => {
  const env = createEnv('steam');
  try {
    const url = 'https://dl.example.com/mods/MyCool_Mod-v1.zip?download=1';
    const outcome = await env.adapter.search('direct', {
      gameName: 'Test Game',
      query: url,
    });
    assert.equal(outcome.results.length, 1);
    const result = outcome.results[0];
    assert.equal(result.source, 'direct');
    assert.equal(result.name, 'MyCool Mod v1');
    assert.equal(result.author, 'dl.example.com');
    assert.equal(result.summary, 'Descarga directa · MyCool_Mod-v1.zip');
    assert.equal(result.pageUrl, new URL(url).toString());
    assert.match(result.id, /^[A-Za-z0-9_-]+$/);

    for (const bad of [
      'http://example.com/mod.zip',
      'https://localhost/mod.zip',
      'https://127.0.0.1/mod.zip',
      'https://192.168.1.5/mod.zip',
      'https://10.0.0.2/mod.zip',
      'https://user:pass@example.com/mod.zip',
      'https://example.com/a b.zip',
      'ftp://example.com/mod.zip',
      'not-a-url',
    ]) {
      await assert.rejects(
        () => env.adapter.search('direct', { gameName: 'Test Game', query: bad }),
        /URL|HTTPS|Host|host|espacios|inválida/
      );
    }

    const download = await env.adapter.resolveDownload('direct', result.id);
    assert.equal(download.source, 'direct');
    assert.equal(download.downloadUrl, new URL(url).toString());
    assert.equal(download.fileName, 'MyCool_Mod-v1.zip');
    assert.equal(download.name, 'MyCool Mod v1');
    assert.equal(download.author, 'dl.example.com');

    const zip = makeZip([['README.txt', 'hola']]);
    const cdnUrl = 'https://cdn.example.com/files/MyCool_Mod-v1.zip';
    const seen: string[] = [];
    const installed = await withMockFetch(
      (u) => {
        seen.push(u);
        if (u === download.downloadUrl) {
          return new Response(null, {
            status: 302,
            headers: { location: cdnUrl },
          });
        }
        if (u === cdnUrl) return bufferResponse(zip);
        throw new Error(`URL inesperada: ${u}`);
      },
      () => env.adapter.installMod(env.game, download, { targetMode: 'mods' })
    );
    assert.deepEqual(seen, [download.downloadUrl, cdnUrl]);
    assert.equal(fs.readFileSync(path.join(env.modsDir, 'README.txt'), 'utf8'), 'hola');
    assert.equal(installed.id, `direct:${result.id}`);
    assert.equal(installed.source, 'direct');
    assert.equal((await env.adapter.listInstalled(env.game.gameKey)).length, 1);
    assert.equal(await env.adapter.uninstallMod(env.game.gameKey, installed.id), true);
    assert.equal(fs.existsSync(path.join(env.modsDir, 'README.txt')), false);

    await assert.rejects(
      () =>
        withMockFetch(
          () =>
            new Response('<!doctype html><html></html>', {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            }),
          () => env.adapter.installMod(env.game, download, { targetMode: 'mods' })
        ),
      /página web/
    );
    await assert.rejects(
      () =>
        withMockFetch(
          () =>
            new Response(null, {
              status: 302,
              headers: { location: 'http://example.com/x.zip' },
            }),
          () => env.adapter.installMod(env.game, download, { targetMode: 'mods' })
        ),
      /HTTPS/
    );
    await assert.rejects(
      () =>
        withMockFetch(
          () =>
            new Response(null, {
              status: 302,
              headers: { location: 'https://127.0.0.1/x.zip' },
            }),
          () => env.adapter.installMod(env.game, download, { targetMode: 'mods' })
        ),
      /Host no permitido/
    );
    await assert.rejects(
      () => env.adapter.resolveDownload('direct', 'abc123'),
      /ID de descarga directa inválido/
    );
  } finally {
    cleanup(env);
  }
});

test('LocalModsAdapter resolves aliases in order and avoids prefix false positives in game names', async () => {
  const env = createEnv('recomp');
  try {
    const outcome = await withMockFetch(
      (url) => {
        const parsed = new URL(url);
        if (parsed.searchParams.get('_sModelName') === 'Game') {
          const q = parsed.searchParams.get('_sSearchString') || '';
          if (q === 'FINAL FANTASY VIII') {
            return jsonResponse({
              _aRecords: [{ _idRow: 6768, _sName: 'Final Fantasy VII' }],
            });
          }
          if (q === 'Dusklight') {
            return jsonResponse({
              _aRecords: [
                {
                  _idRow: 24774,
                  _sName: 'Dusklight (The Legend of Zelda: Twilight Princess PC Port)',
                },
              ],
            });
          }
          if (q === 'The Legend of Zelda: Twilight Princess') {
            return jsonResponse({
              _aRecords: [{ _idRow: 6167, _sName: 'The Legend of Zelda: Twilight Princess' }],
            });
          }
          if (q === 'XC3 Recomp') {
            return jsonResponse({
              _aRecords: [
                { _idRow: 24290, _sName: 'Mystical Ninja Starring Goemon (Recomp)' },
              ],
            });
          }
          if (q === 'Xenoblade Chronicles 3') {
            return jsonResponse({
              _aRecords: [{ _idRow: 16871, _sName: 'Xenoblade Chronicles 3' }],
            });
          }
          if (q === 'Pokémon Scarlet and Pokémon Violet Double Pack') {
            return jsonResponse({
              _aRecords: [{ _idRow: 17220, _sName: 'Pokemon Scarlet & Violet' }],
            });
          }
        }
        if (parsed.pathname.endsWith('/Game/24774/Subfeed')) {
          return jsonResponse({
            _aRecords: [{ _idRow: 1, _sName: 'Dusklight Mod', _aSubmitter: { _sName: 'A' } }],
          });
        }
        if (parsed.pathname.endsWith('/Game/16871/Subfeed')) {
          return jsonResponse({
            _aRecords: [{ _idRow: 2, _sName: 'XC3 Mod', _aSubmitter: { _sName: 'B' } }],
          });
        }
        if (parsed.pathname.endsWith('/Game/17220/Subfeed')) {
          return jsonResponse({
            _aRecords: [{ _idRow: 3, _sName: 'Scarlet Mod', _aSubmitter: { _sName: 'C' } }],
          });
        }
        throw new Error(`URL inesperada: ${url}`);
      },
      async () => {
        const aliasOutcome = await env.adapter.search('gamebanana', {
          gameName: 'The Legend of Zelda: Twilight Princess',
          aliases: ['Dusklight', 'The Legend of Zelda: Twilight Princess'],
          query: '',
        });
        const titleFallback = await env.adapter.search('gamebanana', {
          gameName: 'Xenoblade Chronicles 3',
          aliases: ['XC3 Recomp'],
          query: '',
        });
        const longTitle = await env.adapter.search('gamebanana', {
          gameName: 'Pokémon Scarlet and Pokémon Violet Double Pack',
          query: '',
        });
        const noFalsePositive = await env.adapter.search('gamebanana', {
          gameName: 'FINAL FANTASY VIII',
          query: '',
        });
        return { aliasOutcome, titleFallback, longTitle, noFalsePositive };
      }
    );
    assert.equal(outcome.aliasOutcome.resolvedGameId, '24774');
    assert.equal(outcome.aliasOutcome.results[0]?.id, '1');
    assert.equal(outcome.titleFallback.resolvedGameId, '16871');
    assert.equal(outcome.titleFallback.results[0]?.id, '2');
    assert.equal(outcome.longTitle.resolvedGameId, '17220');
    assert.equal(outcome.longTitle.results[0]?.id, '3');
    assert.equal(outcome.noFalsePositive.resolvedGameId, undefined);
    assert.equal(outcome.noFalsePositive.results.length, 0);
    assert.equal(outcome.noFalsePositive.gameUnmatched, true);
    assert.equal(outcome.noFalsePositive.globalSearch, false);
  } finally {
    cleanup(env);
  }
});

test('LocalModsAdapter resolveDownload picks the newest active file and blocks untrusted hosts', async () => {
  const env = createEnv('steam');
  try {
    const profile = {
      _idRow: 101,
      _sName: 'Master Swords Across Time',
      _sVersion: '1.2',
      _sProfileUrl: 'https://gamebanana.com/mods/101',
      _aSubmitter: { _sName: 'AuthorX' },
      _aFiles: [
        {
          _idRow: 1,
          _sFile: 'old.zip',
          _sDownloadUrl: 'https://gamebanana.com/dl/1',
          _tsDateAdded: 100,
        },
        {
          _idRow: 2,
          _sFile: '../new name.zip',
          _sDownloadUrl: 'https://gamebanana.com/dl/2',
          _tsDateAdded: 200,
        },
        {
          _idRow: 3,
          _sFile: 'archived.zip',
          _sDownloadUrl: 'https://gamebanana.com/dl/3',
          _tsDateAdded: 300,
          _bIsArchived: true,
        },
      ],
    };
    const info = await withMockFetch(
      (url) => {
        if (url.includes('/apiv11/Mod/101/ProfilePage')) return jsonResponse(profile);
        throw new Error(`URL inesperada: ${url}`);
      },
      () => env.adapter.resolveDownload('gamebanana', '101')
    );
    assert.equal(info.modId, '101');
    assert.equal(info.name, 'Master Swords Across Time');
    assert.equal(info.author, 'AuthorX');
    assert.equal(info.version, '1.2');
    assert.equal(info.fileName, 'new name.zip');
    assert.equal(info.downloadUrl, 'https://gamebanana.com/dl/2');

    await assert.rejects(
      () => env.adapter.resolveDownload('gamebanana', '../bad'),
      /ID de mod de GameBanana inválido/
    );

    const evilProfile = {
      _idRow: 102,
      _sName: 'Evil Mod',
      _aFiles: [
        {
          _idRow: 9,
          _sFile: 'evil.zip',
          _sDownloadUrl: 'https://evil.example/evil.zip',
          _tsDateAdded: 200,
        },
      ],
    };
    await assert.rejects(
      () =>
        withMockFetch(
          () => jsonResponse(evilProfile),
          () => env.adapter.resolveDownload('gamebanana', '102')
        ),
      /Dominio de descarga no permitido/
    );
  } finally {
    cleanup(env);
  }
});

test('LocalModsAdapter never falls back to global mod search when no exact game profile exists (FFVIII vs FFX)', async () => {
  const env = createEnv('steam');
  try {
    const urls: string[] = [];
    const outcome = await withMockFetch(
      (url) => {
        urls.push(url);
        const parsed = new URL(url);
        if (parsed.searchParams.get('_sModelName') === 'Game') {
          return jsonResponse({
            _aRecords: [
              { _idRow: 3174, _sName: 'Final Fantasy X', _nSubscriberCount: 900 },
              { _idRow: 6768, _sName: 'Final Fantasy VII', _nSubscriberCount: 700 },
            ],
          });
        }
        // Buscar mods (global o por _idGameRow) sin una ficha exacta sería un falso positivo
        throw new Error(`No debería buscar mods sin ficha exacta: ${url}`);
      },
      () =>
        env.adapter.search('gamebanana', {
          gameName: 'FINAL FANTASY VIII',
          query: 'cloud',
        })
    );

    assert.equal(outcome.results.length, 0);
    assert.equal(outcome.resolvedGameId, undefined);
    assert.equal(outcome.gameUnmatched, true);
    assert.equal(outcome.globalSearch, false);
    assert.ok(urls.length >= 1);
    assert.ok(urls.every((u) => new URL(u).searchParams.get('_sModelName') === 'Game'));
  } finally {
    cleanup(env);
  }
});

test('LocalModsAdapter never returns mods from another GameBanana game id', async () => {
  const env = createEnv('steam');
  try {
    const outcome = await withMockFetch(
      (url) => {
        const parsed = new URL(url);
        if (parsed.searchParams.get('_sModelName') === 'Game') {
          return jsonResponse({
            _aRecords: [
              { _idRow: 15536, _sName: 'Final Fantasy VII REMAKE', _nSubscriberCount: 500 },
              { _idRow: 8182, _sName: 'Final Fantasy VI' },
            ],
          });
        }
        if (parsed.searchParams.get('_sModelName') === 'Mod') {
          assert.equal(parsed.searchParams.get('_idGameRow'), '15536');
          return jsonResponse({
            _aRecords: [
              {
                _idRow: 1,
                _sName: 'Correct Game Mod',
                _aGame: { _idRow: 15536, _sName: 'Final Fantasy VII REMAKE' },
              },
              {
                _idRow: 2,
                _sName: 'Wrong Game Mod',
                _aGame: { _idRow: 8182, _sName: 'Final Fantasy VI' },
              },
              {
                _idRow: 3,
                _sName: 'Mod Without Game Id',
              },
            ],
          });
        }
        throw new Error(`URL inesperada: ${url}`);
      },
      () =>
        env.adapter.search('gamebanana', {
          gameName: 'Final Fantasy VII Remake',
          query: 'cloud',
        })
    );

    assert.equal(outcome.resolvedGameId, '15536');
    assert.equal(outcome.gameUnmatched, false);
    assert.deepEqual(
      outcome.results.map((r) => r.id),
      ['1']
    );
    assert.equal(outcome.results[0].gameName, 'Final Fantasy VII REMAKE');
  } finally {
    cleanup(env);
  }
});

test('LocalModsAdapter search resolves the GameBanana game and maps feed records', async () => {
  const env = createEnv('recomp');
  try {
    const seenUrls: string[] = [];
    const outcome = await withMockFetch(
      (url) => {
        seenUrls.push(url);
        const parsed = new URL(url);
        if (parsed.searchParams.get('_sModelName') === 'Game') {
          return jsonResponse({
            _aRecords: [
              {
                _idRow: 24774,
                _sName: 'Dusklight (The Legend of Zelda: Twilight Princess PC Port)',
                _nSubscriberCount: 120,
              },
              { _idRow: 99999, _sName: 'Totally Unrelated Game' },
            ],
          });
        }
        if (parsed.pathname.endsWith('/Game/24774/Subfeed')) {
          return jsonResponse({
            _aRecords: [
              {
                _idRow: 744604,
                _sName: 'Master Swords Across Time',
                _aSubmitter: { _sName: 'AuthorX' },
                _aPreviewMedia: {
                  _aImages: [
                    {
                      _sBaseUrl: 'https://images.gamebanana.com/img/ss/mods',
                      _sFile530: '530-a.jpg',
                      _sFile: 'a.jpg',
                    },
                  ],
                },
                _nDownloadCount: 1500,
                _nLikeCount: 10,
                _nViewCount: 200,
                _sVersion: '1.2',
                _sText: '<p>Hola <b>mundo</b></p>',
                _sProfileUrl: 'https://gamebanana.com/mods/744604',
              },
              { _idRow: 758460, _sName: 'Sin archivos', _bHasFiles: false },
            ],
          });
        }
        throw new Error(`URL inesperada: ${url}`);
      },
      () =>
        env.adapter.search('gamebanana', {
          gameName: 'The Legend of Zelda: Twilight Princess',
          query: '',
        })
    );

    assert.equal(outcome.resolvedGameId, '24774');
    assert.equal(
      outcome.resolvedGameName,
      'Dusklight (The Legend of Zelda: Twilight Princess PC Port)'
    );
    assert.equal(outcome.globalSearch, false);
    assert.equal(outcome.results.length, 1);
    const first = outcome.results[0];
    assert.equal(first.id, '744604');
    assert.equal(first.source, 'gamebanana');
    assert.equal(first.name, 'Master Swords Across Time');
    assert.equal(first.author, 'AuthorX');
    assert.equal(first.summary, 'Hola mundo');
    assert.equal(first.imageUrl, 'https://images.gamebanana.com/img/ss/mods/530-a.jpg');
    assert.equal(first.pageUrl, 'https://gamebanana.com/mods/744604');
    assert.equal(first.version, '1.2');
    assert.equal(first.downloads, 1500);
    assert.equal(first.likes, 10);
    assert.equal(first.views, 200);
    assert.ok(seenUrls.some((u) => u.includes('/Game/24774/Subfeed')));
  } finally {
    cleanup(env);
  }
});
