import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import type { LauncherProfile, RecompGame, RunningRecompGame } from '@artag/contracts';
import type { RecompLauncherPort } from '../../../../domain/ports/out/RecompLauncherPort.js';

interface RawLibraryEntry {
  id?: string;
  name?: string;
  version?: string;
  tag?: string;
  path?: string;
  exe?: string;
  args?: string;
  size?: number;
  played_secs?: number;
  last_played?: number;
}

interface RawCatalogApp {
  id?: string;
  name?: string;
  game?: string;
  origin?: string;
  version?: string;
  cover?: string;
  hero?: string;
  project_grid?: string;
  logo?: string;
  downloads?: number;
  systems?: string | string[];
}

interface RawGameManifest {
  start?: {
    program?: string[];
    args?: string[];
  };
}

function runPs(script: string, timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { timeout, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout.trim());
      }
    );
  });
}

export class LocalRecompAdapter implements RecompLauncherPort {
  private readonly exePath: string;
  private readonly dataDir: string;

  constructor(customExePath?: string, customDataDir?: string) {
    const localAppData = process.env.LOCALAPPDATA || '';
    const appData = process.env.APPDATA || '';
    this.exePath =
      customExePath || path.join(localAppData, 'RecompLauncher', 'recomplauncher.exe');
    this.dataDir = customDataDir || path.join(appData, 'com.recomplauncher.app');
  }

  isInstalled(): boolean {
    return fs.existsSync(this.exePath) || fs.existsSync(path.join(this.dataDir, 'library.json'));
  }

  async isLauncherRunning(): Promise<boolean> {
    try {
      const out = await runPs(
        `if (Get-Process -Name 'recomplauncher' -ErrorAction SilentlyContinue) { 'true' } else { 'false' }`
      );
      return out.trim().toLowerCase() === 'true';
    } catch {
      return false;
    }
  }

  async getProfile(): Promise<LauncherProfile> {
    try {
      const accountPath = path.join(this.dataDir, 'account.json');
      if (fs.existsSync(accountPath)) {
        const raw = JSON.parse(fs.readFileSync(accountPath, 'utf8')) as Record<string, unknown>;
        const username =
          (typeof raw.username === 'string' && raw.username) ||
          (typeof raw.handle === 'string' && raw.handle) ||
          (typeof raw.name === 'string' && raw.name) ||
          (typeof raw.display_name === 'string' && raw.display_name) ||
          '';
        if (username) {
          return {
            loggedIn: true,
            username,
            avatarUrl: typeof raw.avatar === 'string' ? raw.avatar : undefined,
            subtitle: 'Cuenta RecompLauncher',
          };
        }
      }

      const profileDir = path.join(this.dataDir, 'profile');
      if (fs.existsSync(profileDir)) {
        const card = fs.readdirSync(profileDir).find((f) => f.startsWith('card-') && f.endsWith('.json'));
        if (card) {
          const handle = card.replace(/^card-/, '').replace(/\.json$/, '');
          return {
            loggedIn: true,
            username: handle,
            subtitle: 'Perfil local',
          };
        }
      }
    } catch {
      // Ignore profile parse errors
    }

    return { loggedIn: false, username: 'Invitado' };
  }

  private resolveExeAndArgs(entry: RawLibraryEntry): { exePath: string; args: string[] } {
    const installPath = entry.path || '';
    if (!installPath || !fs.existsSync(installPath)) {
      return { exePath: '', args: [] };
    }

    const extraArgs = entry.args
      ? entry.args
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    // 1. Direct exe from library.json
    if (entry.exe) {
      const candidate = path.join(installPath, entry.exe);
      if (fs.existsSync(candidate)) {
        return { exePath: candidate, args: extraArgs };
      }
    }

    // 2. Manifest recomplauncher.json inside game directory
    const manifestPath = path.join(installPath, 'recomplauncher.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as RawGameManifest;
        const programs = manifest.start?.program ?? [];
        const manifestArgs = manifest.start?.args ?? [];
        for (const prog of programs) {
          if (!prog.toLowerCase().endsWith('.exe')) continue;
          const candidate = path.join(installPath, prog);
          if (fs.existsSync(candidate)) {
            return { exePath: candidate, args: [...manifestArgs, ...extraArgs] };
          }
        }
      } catch {
        // Ignore invalid manifest
      }
    }

    // 3. Fallback: first non-crashpad .exe in installPath
    try {
      const exes = fs
        .readdirSync(installPath)
        .filter(
          (f) =>
            f.toLowerCase().endsWith('.exe') &&
            !f.toLowerCase().includes('crashpad') &&
            !f.toLowerCase().includes('unins')
        );
      if (exes.length > 0) {
        return { exePath: path.join(installPath, exes[0]), args: extraArgs };
      }
    } catch {
      // ignore
    }

    return { exePath: '', args: extraArgs };
  }

  async getLibraryAndCatalog(): Promise<{ installed: RecompGame[]; catalog: RecompGame[] }> {
    const catalogById = new Map<string, RawCatalogApp>();
    const rawCatalogList: RawCatalogApp[] = [];

    const catalogPath = path.join(this.dataDir, 'cache', 'pc-catalog.json');
    if (fs.existsSync(catalogPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as {
          apps?: RawCatalogApp[];
        };
        if (Array.isArray(parsed.apps)) {
          for (const app of parsed.apps) {
            if (app.id) {
              catalogById.set(app.id, app);
              rawCatalogList.push(app);
            }
          }
        }
      } catch {
        // Ignore catalog read errors
      }
    }

    const installed: RecompGame[] = [];
    const installedIds = new Set<string>();

    const libraryPath = path.join(this.dataDir, 'library.json');
    if (fs.existsSync(libraryPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(libraryPath, 'utf8')) as {
          installed?: Record<string, RawLibraryEntry>;
        };
        const entries = Object.values(parsed.installed || {});
        for (const entry of entries) {
          if (!entry.id || !entry.name) continue;
          installedIds.add(entry.id);
          const cat = catalogById.get(entry.id);
          const { exePath, args } = this.resolveExeAndArgs(entry);
          const installPath = entry.path || '';
          const coverImage = cat?.hero || cat?.cover || cat?.project_grid || cat?.logo || '';

          installed.push({
            id: entry.id,
            name: entry.name,
            gameTitle: cat?.game || entry.name,
            origin: (cat?.origin || 'pc').toUpperCase(),
            version: entry.version || entry.tag || cat?.version || '',
            coverImage,
            installPath,
            exePath,
            launchArgs: args,
            sizeMb: entry.size ? Math.round(entry.size / 1048576) : 0,
            playedMins: entry.played_secs ? Math.round(entry.played_secs / 60) : 0,
            lastPlayed: entry.last_played || 0,
            installed: true,
            isRunning: false,
            hasModsFolder: Boolean(installPath && fs.existsSync(path.join(installPath, 'mods'))),
            hasSavesFolder: Boolean(installPath && fs.existsSync(path.join(installPath, 'save'))),
          });
        }
      } catch {
        // Ignore library parse errors
      }
    }

    installed.sort((a, b) => {
      if (b.lastPlayed !== a.lastPlayed) return b.lastPlayed - a.lastPlayed;
      return a.name.localeCompare(b.name);
    });

    // Top 80 Windows-compatible catalog entries (excluding already installed)
    const catalog: RecompGame[] = rawCatalogList
      .filter((app) => {
        if (!app.id || !app.name || installedIds.has(app.id)) return false;
        if (!app.systems) return true;
        const sys = Array.isArray(app.systems)
          ? app.systems.join(' ').toLowerCase()
          : String(app.systems).toLowerCase();
        return sys.includes('windows');
      })
      .sort((a, b) => (b.downloads || 0) - (a.downloads || 0))
      .slice(0, 80)
      .map((app) => ({
        id: app.id!,
        name: app.name!,
        gameTitle: app.game || app.name!,
        origin: (app.origin || 'pc').toUpperCase(),
        version: app.version || '',
        coverImage: app.hero || app.cover || app.project_grid || app.logo || '',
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
      }));

    return { installed, catalog };
  }

  async getRunningGames(installedGames: RecompGame[]): Promise<RunningRecompGame[]> {
    const withPaths = installedGames.filter((g) => g.installPath);
    if (withPaths.length === 0) return [];

    try {
      const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | Select-Object ProcessId, Name, ExecutablePath | ConvertTo-Json -Compress
`;
      const raw = await runPs(ps);
      if (!raw) return [];

      const parsed = JSON.parse(raw) as
        | { ProcessId: number; Name: string; ExecutablePath: string }
        | Array<{ ProcessId: number; Name: string; ExecutablePath: string }>;
      const procs = Array.isArray(parsed) ? parsed : [parsed];

      const runningMap = new Map<string, RunningRecompGame>();
      for (const proc of procs) {
        const exeLower = (proc.ExecutablePath || '').toLowerCase();
        if (exeLower.includes('crashpad')) continue;
        for (const game of withPaths) {
          const dirLower = game.installPath.toLowerCase();
          if (exeLower.startsWith(dirLower + '\\') || exeLower.startsWith(dirLower + '/')) {
            if (!runningMap.has(game.id)) {
              runningMap.set(game.id, {
                id: game.id,
                name: game.name,
                pid: proc.ProcessId,
                processName: proc.Name,
              });
            }
            break;
          }
        }
      }

      return Array.from(runningMap.values());
    } catch {
      return [];
    }
  }

  async launchLauncher(): Promise<void> {
    if (!fs.existsSync(this.exePath)) {
      throw new Error('No se encontró recomplauncher.exe');
    }
    const safeExe = this.exePath.replace(/'/g, "''");
    await runPs(`Start-Process -FilePath '${safeExe}'`);
  }

  async shutdownLauncher(): Promise<void> {
    await runPs(`Stop-Process -Name 'recomplauncher' -Force -ErrorAction SilentlyContinue`);
  }

  async launchGame(game: RecompGame): Promise<void> {
    if (!game.exePath || !fs.existsSync(game.exePath)) {
      throw new Error(`Ejecutable no encontrado para ${game.name}`);
    }
    const safeExe = game.exePath.replace(/'/g, "''");
    const safeDir = game.installPath.replace(/'/g, "''");
    if (game.launchArgs.length > 0) {
      const argsList = game.launchArgs.map((a) => `'${a.replace(/'/g, "''")}'`).join(',');
      await runPs(
        `Start-Process -FilePath '${safeExe}' -WorkingDirectory '${safeDir}' -ArgumentList @(${argsList})`
      );
    } else {
      await runPs(`Start-Process -FilePath '${safeExe}' -WorkingDirectory '${safeDir}'`);
    }
  }

  async closeGame(game: RecompGame): Promise<{ closed: boolean; count: number }> {
    if (!game.installPath) return { closed: false, count: 0 };
    const safeDir = game.installPath.replace(/'/g, "''");
    const ps = `
$folder = '${safeDir}'.ToLower()
$procs = Get-CimInstance Win32_Process | Where-Object {
  $_.ExecutablePath -and $_.ExecutablePath.ToLower().StartsWith($folder + '\\')
}
$count = 0
foreach ($p in $procs) {
  $count++
  try {
    $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
    if ($gp) { $null = $gp.CloseMainWindow() }
  } catch {}
}
if ($count -gt 0) {
  Start-Sleep -Milliseconds 1500
  foreach ($p in $procs) {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
}
Write-Output $count
`;
    try {
      const out = await runPs(ps, 10000);
      const count = Number(out.trim()) || 0;
      return { closed: count > 0, count };
    } catch {
      return { closed: false, count: 0 };
    }
  }

  async openFolder(folderPath: string): Promise<void> {
    try {
      if (folderPath && !fs.existsSync(folderPath)) {
        fs.mkdirSync(folderPath, { recursive: true });
      }
    } catch {
      // Si no se puede crear, Explorer mostrará el error correspondiente
    }
    const safe = folderPath.replace(/'/g, "''");
    await runPs(`Start-Process -FilePath 'explorer.exe' -ArgumentList '${safe}'`);
  }

  getDefaultGamesFolder(): string {
    return 'E:\\Juegos';
  }

  getSavesRootFolder(): string {
    return path.join(this.dataDir, 'saves');
  }
}
