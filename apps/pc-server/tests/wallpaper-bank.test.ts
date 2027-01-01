import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { INITIAL_STANDBY_CONFIG, type StandbyConfig, type StandbyWallpaperItem } from '@artag/contracts';
import { StandbyModule } from '../src/application/modules/standby/StandbyModule.js';
import type { StandbyConfigPort } from '../src/domain/ports/out/StandbyConfigPort.js';
import {
  WallpaperBankService,
  type WallpaperBankPort,
} from '../src/infrastructure/adapters/out/standby/WallpaperBankService.js';

function createMemoryConfigStore(initial: Partial<StandbyConfig> = {}): StandbyConfigPort {
  let current: StandbyConfig = { ...INITIAL_STANDBY_CONFIG, ...initial };
  return {
    load: () => ({ ...current }),
    save: (cfg) => {
      current = { ...cfg };
    },
  };
}

function createFakeBank(): WallpaperBankPort & { items: StandbyWallpaperItem[] } {
  const items: StandbyWallpaperItem[] = [];
  return {
    items,
    async searchWallhaven(query: string) {
      return [
        {
          id: 'wh-abc123',
          source: 'wallhaven',
          title: `${query} #abc123`,
          thumbUrl: 'https://th.wallhaven.cc/lg/abc123.jpg',
          imageUrl: 'https://w.wallhaven.cc/full/ab/wallhaven-abc123.jpg',
        },
      ];
    },
    async fetchBingDaily() {
      return {
        id: 'bing-20270101',
        source: 'bing',
        title: 'Nebulosa de Año Nuevo',
        thumbUrl: 'https://www.bing.com/th?id=test.jpg',
        imageUrl: 'https://www.bing.com/th?id=test.jpg',
      };
    },
    async downloadToCache(input) {
      const saved: StandbyWallpaperItem = {
        id: input.id,
        source: input.source,
        title: input.title,
        thumbUrl: `/api/standby/wallpapers/${input.id}.jpg`,
        imageUrl: `/api/standby/wallpapers/${input.id}.jpg`,
        localFile: `${input.id}.jpg`,
      };
      items.push(saved);
      return saved;
    },
    listLocal() {
      return [...items];
    },
    deleteLocal(fileName: string) {
      const idx = items.findIndex((i) => i.localFile === fileName);
      if (idx < 0) return false;
      items.splice(idx, 1);
      return true;
    },
    resolveLocalPath() {
      return null;
    },
  };
}

describe('WallpaperBankService security', () => {
  it('blocks path traversal and unsupported extensions', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'artag-wp-'));
    try {
      const svc = new WallpaperBankService(tmpDir);
      assert.equal(svc.resolveLocalPath('../secret.txt'), null);
      assert.equal(svc.resolveLocalPath('..\\secret.jpg'), null);
      assert.equal(svc.resolveLocalPath('evil.exe'), null);
      assert.equal(svc.deleteLocal('../something.jpg'), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('StandbyModule wallpaper bank actions', () => {
  it('searches, applies, clamps dim/blur/rotate, fetches Bing daily and deletes', async () => {
    const bank = createFakeBank();
    const mod = new StandbyModule(createMemoryConfigStore(), bank);

    const searchRes = await mod.executeAction('search_wallpapers', { query: 'cyberpunk', darkOnly: true });
    assert.equal(searchRes.ok, true);
    assert.equal(mod.getState().wallpaperSearchResults.length, 1);

    const applyRes = await mod.executeAction('apply_wallpaper', {
      id: 'wh-abc123',
      source: 'wallhaven',
      title: 'Cyberpunk',
      imageUrl: 'https://w.wallhaven.cc/full/ab/wallhaven-abc123.jpg',
    });
    assert.equal(applyRes.ok, true);
    assert.equal(mod.getState().config.mode, 'wallpaper');
    assert.equal(mod.getState().config.wallpaperUrl, '/api/standby/wallpapers/wh-abc123.jpg');
    assert.equal(mod.getState().wallpapers.length, 1);

    const cfgRes = await mod.executeAction('update_config', {
      wallpaperDim: 120, // clamped to 85
      wallpaperBlur: 50, // clamped to 16
      wallpaperRotateMinutes: 60,
    });
    assert.equal(cfgRes.ok, true);
    assert.equal(mod.getState().config.wallpaperDim, 85);
    assert.equal(mod.getState().config.wallpaperBlur, 16);
    assert.equal(mod.getState().config.wallpaperRotateMinutes, 60);

    const bingRes = await mod.executeAction('fetch_bing_daily');
    assert.equal(bingRes.ok, true);
    assert.equal(mod.getState().wallpapers.length, 2);

    const delRes = await mod.executeAction('delete_wallpaper', { localFile: 'bing-20270101.jpg' });
    assert.equal(delRes.ok, true);
    assert.equal(mod.getState().wallpapers.length, 1);
    assert.equal(mod.getState().config.wallpaperUrl, '/api/standby/wallpapers/wh-abc123.jpg');

    mod.dispose();
  });
});
