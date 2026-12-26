import { execFile, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { PlayniteGame } from '@artag/contracts';
import type {
  PlayniteLibrarySnapshot,
  PlaynitePort,
} from '../../../../domain/ports/out/PlaynitePort.js';
import { isSafeLocalExecutablePath } from '../../../utils/urlSecurity.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class LocalPlayniteAdapter implements PlaynitePort {
  private readonly playniteDir: string;
  private readonly exportJsonPath: string;

  constructor(options?: { playniteDir?: string; exportJsonPath?: string }) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    this.playniteDir = options?.playniteDir || path.join(localAppData, 'Playnite');
    this.exportJsonPath =
      options?.exportJsonPath || path.join(appData, 'ArtagStreamDeck', 'playnite-library.json');
  }

  isInstalled(): boolean {
    return (
      fs.existsSync(path.join(this.playniteDir, 'Playnite.DesktopApp.exe')) ||
      fs.existsSync(path.join(this.playniteDir, 'Playnite.FullscreenApp.exe'))
    );
  }

  async getLibrarySnapshot(): Promise<PlayniteLibrarySnapshot> {
    const installed = this.isInstalled();
    if (!installed) {
      return { installed: false, running: false, libraryExported: false, sources: [], games: [] };
    }
    const running = await this.isPlayniteRunning();

    if (!fs.existsSync(this.exportJsonPath)) {
      return { installed: true, running, libraryExported: false, sources: [], games: [] };
    }

    try {
      const raw = fs.readFileSync(this.exportJsonPath, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
      const games: PlayniteGame[] = [];
      const sourceSet = new Set<string>();

      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const id = typeof rec.id === 'string' ? rec.id.trim() : '';
        const name = typeof rec.name === 'string' ? rec.name.trim() : '';
        if (!id || !name) continue;
        const source = typeof rec.source === 'string' && rec.source.trim() ? rec.source.trim() : 'Local';
        const platform = typeof rec.platform === 'string' && rec.platform.trim() ? rec.platform.trim() : 'PC';
        sourceSet.add(source);
        games.push({
          id,
          name,
          source,
          platform,
          installed: Boolean(rec.installed),
          installDir: typeof rec.installDir === 'string' ? rec.installDir : '',
          playtimeMinutes:
            typeof rec.playtimeMinutes === 'number' && Number.isFinite(rec.playtimeMinutes)
              ? Math.max(0, Math.floor(rec.playtimeMinutes))
              : 0,
          running: false,
          coverPath: typeof rec.coverPath === 'string' ? rec.coverPath : '',
        });
      }

      games.sort((a, b) => {
        if (a.installed !== b.installed) return a.installed ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      return {
        installed: true,
        running,
        libraryExported: true,
        sources: Array.from(sourceSet).sort((a, b) => a.localeCompare(b)),
        games,
      };
    } catch {
      return { installed: true, running, libraryExported: false, sources: [], games: [] };
    }
  }

  async launchGame(gameId: string): Promise<void> {
    const clean = (gameId || '').trim();
    if (!GUID_RE.test(clean)) {
      throw new Error('ID de juego de Playnite inválido');
    }
    const uri = `playnite://playnite/start/${clean}`;
    if (process.platform === 'win32') {
      const child = spawn('explorer.exe', [uri], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
    }
  }

  async openPlaynite(mode: 'desktop' | 'fullscreen'): Promise<void> {
    const exeName = mode === 'fullscreen' ? 'Playnite.FullscreenApp.exe' : 'Playnite.DesktopApp.exe';
    const exePath = isSafeLocalExecutablePath(path.join(this.playniteDir, exeName));
    if (!exePath) {
      throw new Error(`No se encontró ${exeName} en este PC`);
    }
    if (process.platform === 'win32') {
      const child = spawn('explorer.exe', [exePath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
    }
  }

  async closeGame(_gameId: string): Promise<void> {
    // Closing generic launcher-spawned games safely requires PID tracking; open Playnite instead.
    throw new Error('Cierra el juego desde la ventana activa o Playnite');
  }

  private isPlayniteRunning(): Promise<boolean> {
    if (process.platform !== 'win32') return Promise.resolve(false);
    return new Promise((resolve) => {
      execFile(
        'tasklist',
        ['/NH', '/FO', 'CSV'],
        { timeout: 2500, windowsHide: true },
        (_err, stdout) => {
          const text = String(stdout || '').toLowerCase();
          resolve(text.includes('playnite.desktopapp.exe') || text.includes('playnite.fullscreenapp.exe'));
        }
      );
    });
  }
}
