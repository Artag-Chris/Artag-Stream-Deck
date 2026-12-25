import fs from 'fs';
import os from 'os';
import path from 'path';
import type { InstalledMod, ModSource } from '@artag/contracts';
import type {
  ModDownloadInfo,
  ModGameContext,
  ModInstallOptions,
  ModInstallProgress,
  ModsPort,
  ModSearchOutcome,
  ModSearchQuery,
} from '../../../../domain/ports/out/ModsPort.js';
import { GameBananaClient } from './gameBananaClient.js';
import { extractIntoGame, restoreAndRemoveModFiles, type ExtractionResult } from './modArchive.js';
import { downloadToFile } from './modDownload.js';
import {
  cleanFileName,
  decodeDirectId,
  describeDirectUrl,
  encodeDirectId,
  isPathInside,
  validateDirectDownloadUrl,
  type LocalModsAdapterOptions,
  type ModManifest,
  type StoredInstalledMod,
} from './modUtils.js';

export class LocalModsAdapter implements ModsPort {
  private readonly manifestPath: string;
  private readonly cacheRoot: string;
  private readonly backupsRoot: string;
  private readonly gameBanana = new GameBananaClient();
  private manifest: ModManifest | null = null;

  constructor(options: LocalModsAdapterOptions = {}) {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || os.tmpdir();
    const dataDir = path.join(appData, 'ArtagStreamDeck');
    this.manifestPath = options.manifestPath || path.join(dataDir, 'mods.json');
    this.cacheRoot = options.cacheRoot || path.join(localAppData, 'ArtagStreamDeck', 'mods-cache');
    this.backupsRoot = options.backupsRoot || path.join(dataDir, 'mod-backups');
  }

  private loadManifest(): ModManifest {
    if (this.manifest) return this.manifest;
    try {
      if (fs.existsSync(this.manifestPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.manifestPath, 'utf8')) as Partial<ModManifest>;
        if (parsed && typeof parsed === 'object' && parsed.installed && typeof parsed.installed === 'object') {
          const installed: Record<string, StoredInstalledMod[]> = {};
          for (const [gameKey, list] of Object.entries(parsed.installed)) {
            if (Array.isArray(list)) {
              installed[gameKey] = list.filter(
                (m) => m && typeof m === 'object' && typeof m.id === 'string'
              ) as StoredInstalledMod[];
            }
          }
          this.manifest = { version: 1, installed };
          return this.manifest;
        }
      }
    } catch {
      // ignore corrupt manifest and recreate
    }
    this.manifest = { version: 1, installed: {} };
    return this.manifest;
  }

  private saveManifest(): void {
    const manifest = this.loadManifest();
    const dir = path.dirname(this.manifestPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.manifestPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
    fs.renameSync(tmp, this.manifestPath);
  }

  private toPublic(record: StoredInstalledMod): InstalledMod {
    return {
      id: record.id,
      source: record.source,
      modId: record.modId,
      name: record.name,
      author: record.author,
      version: record.version,
      fileName: record.fileName,
      installedAt: record.installedAt,
      targetDir: record.targetDir,
      gameKey: record.gameKey,
    };
  }

  async search(source: ModSource, params: ModSearchQuery): Promise<ModSearchOutcome> {
    if (source === 'direct') {
      const url = validateDirectDownloadUrl(String(params.query || ''));
      const info = describeDirectUrl(url);
      return {
        results: [
          {
            id: encodeDirectId(url),
            source: 'direct',
            name: info.name,
            author: info.host,
            summary: `Descarga directa · ${info.fileName}`,
            imageUrl: '',
            pageUrl: url,
            gameName: params.gameName,
          },
        ],
        globalSearch: false,
      };
    }
    if ((source as string) !== 'gamebanana') {
      throw new Error(`Fuente de mods no soportada: ${String(source)}`);
    }
    return this.gameBanana.search(params);
  }

  async resolveDownload(source: ModSource, modId: string): Promise<ModDownloadInfo> {
    if (source === 'direct') {
      const url = decodeDirectId(modId);
      const info = describeDirectUrl(url);
      return {
        source: 'direct',
        modId,
        name: info.name,
        author: info.host,
        fileName: info.fileName,
        downloadUrl: url,
        pageUrl: url,
      };
    }
    if ((source as string) !== 'gamebanana') {
      throw new Error(`Fuente de mods no soportada: ${String(source)}`);
    }
    return this.gameBanana.resolveDownload(modId);
  }

  async installMod(
    game: ModGameContext,
    download: ModDownloadInfo,
    options: ModInstallOptions,
    onProgress?: (progress: ModInstallProgress) => void
  ): Promise<InstalledMod> {
    const gameDir = path.resolve(game.gameDir);
    const modsDir = path.resolve(game.modsDir);
    if (!fs.existsSync(gameDir) || !fs.statSync(gameDir).isDirectory()) {
      throw new Error(`La carpeta del juego no existe: ${gameDir}`);
    }
    if (!isPathInside(gameDir, modsDir)) {
      throw new Error('La carpeta de mods debe estar dentro de la carpeta del juego');
    }

    const installedId = `${download.source}:${download.modId}`;
    const existing = this.loadManifest().installed[game.gameKey]?.find((m) => m.id === installedId);
    if (existing) {
      this.removeInstalled(game.gameKey, installedId);
    }

    let lastEmit = 0;
    let lastStatus = '';
    const emit = (progress: ModInstallProgress, force = false): void => {
      if (!onProgress) return;
      const now = Date.now();
      if (!force && progress.status === lastStatus && now - lastEmit < 250) return;
      lastEmit = now;
      lastStatus = progress.status;
      onProgress(progress);
    };

    emit(
      {
        status: 'resolving',
        progress: 0,
        message: 'Resolviendo archivo...',
        fileName: download.fileName,
        name: download.name,
      },
      true
    );

    fs.mkdirSync(this.cacheRoot, { recursive: true });
    const tempArchive = path.join(
      this.cacheRoot,
      `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${cleanFileName(download.fileName)}`
    );
    const tempExtractDir = path.join(
      this.cacheRoot,
      `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_extract`
    );

    try {
      await downloadToFile(
        download.downloadUrl,
        tempArchive,
        (percent, bytes) => {
          emit({
            status: 'downloading',
            progress: percent,
            message:
              percent != null
                ? `Descargando... ${Math.round(percent)}%`
                : `Descargando... ${(bytes / (1024 * 1024)).toFixed(1)} MB`,
            fileName: download.fileName,
          });
        },
        download.source
      );
      emit(
        {
          status: 'extracting',
          progress: 100,
          message: 'Extrayendo archivos...',
          fileName: download.fileName,
        },
        true
      );
      const extraction = await extractIntoGame({
        archivePath: tempArchive,
        tempExtractDir,
        game,
        gameDir,
        modsDir,
        options,
        fileName: download.fileName,
        backupsRoot: this.backupsRoot,
      });
      return this.commitInstalled(game, download, extraction);
    } finally {
      try {
        if (fs.existsSync(tempArchive)) fs.unlinkSync(tempArchive);
      } catch {
        // ignore cleanup failure
      }
      try {
        if (fs.existsSync(tempExtractDir)) fs.rmSync(tempExtractDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure
      }
    }
  }

  private commitInstalled(
    game: ModGameContext,
    download: ModDownloadInfo,
    extraction: ExtractionResult
  ): InstalledMod {
    const manifest = this.loadManifest();
    const installedId = `${download.source}:${download.modId}`;
    const record: StoredInstalledMod = {
      id: installedId,
      source: download.source,
      modId: download.modId,
      name: download.name,
      author: download.author,
      version: download.version,
      fileName: download.fileName,
      installedAt: Date.now(),
      targetDir: extraction.targetDir,
      gameKey: game.gameKey,
      files: extraction.files,
      backups: extraction.backups,
    };
    const list = manifest.installed[game.gameKey] || [];
    manifest.installed[game.gameKey] = list.filter((m) => m.id !== installedId).concat(record);
    this.saveManifest();
    return this.toPublic(record);
  }

  async listInstalled(gameKey: string): Promise<InstalledMod[]> {
    const list = this.loadManifest().installed[gameKey] || [];
    return list
      .slice()
      .sort((a, b) => b.installedAt - a.installedAt)
      .map((m) => this.toPublic(m));
  }

  async uninstallMod(gameKey: string, installedId: string): Promise<boolean> {
    return this.removeInstalled(gameKey, installedId);
  }

  private removeInstalled(gameKey: string, installedId: string): boolean {
    const manifest = this.loadManifest();
    const list = manifest.installed[gameKey] || [];
    const record = list.find((m) => m.id === installedId);
    if (!record) return false;
    restoreAndRemoveModFiles(record);
    manifest.installed[gameKey] = list.filter((m) => m.id !== installedId);
    if (manifest.installed[gameKey].length === 0) {
      delete manifest.installed[gameKey];
    }
    this.saveManifest();
    return true;
  }
}
