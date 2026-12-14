import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import type {
  RunningSteamGame,
  SteamAccount,
  SteamFriend,
  SteamFriendStatus,
  SteamGame,
  SteamLibraryFolder,
} from '@artag/contracts';
import type { SteamLibraryPort } from '../../../../domain/ports/out/SteamLibraryPort.js';

const STEAM64_BASE = 76561197960265728n;

const IGNORED_APP_IDS = new Set([
  '7',
  '228980', // Steamworks Common Redistributables
  '1070560', // Steam Linux Runtime
  '1391110', // Steam Linux Runtime - Soldier
  '1628350', // Steam Linux Runtime - Sniper
]);

interface CachedAppInfo {
  name: string;
  type: string;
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

function parseAcfField(content: string, key: string): string {
  const regex = new RegExp(`"${key}"\\s+"([^"]*)"`, 'i');
  const match = content.match(regex);
  return match ? match[1] : '';
}

interface LocalConfigAppEntry {
  appId: string;
  lastPlayed: number;
  playtimeMin: number;
}

function parseLocalConfigApps(content: string): LocalConfigAppEntry[] {
  const appsMarker = '"apps"';
  const startIdx = content.indexOf(appsMarker);
  if (startIdx === -1) return [];

  const braceStart = content.indexOf('{', startIdx + appsMarker.length);
  if (braceStart === -1) return [];

  // Extract balanced top-level blocks inside "apps" { ... }
  const entries: LocalConfigAppEntry[] = [];
  let i = braceStart + 1;
  const len = content.length;

  while (i < len) {
    // Skip whitespace
    while (i < len && /\s/.test(content[i])) i++;
    if (i >= len || content[i] === '}') break;

    if (content[i] !== '"') {
      i++;
      continue;
    }

    // Read key
    const keyEnd = content.indexOf('"', i + 1);
    if (keyEnd === -1) break;
    const key = content.slice(i + 1, keyEnd);
    i = keyEnd + 1;

    // Skip whitespace
    while (i < len && /\s/.test(content[i])) i++;

    if (content[i] === '{') {
      // Find matching closing brace
      let depth = 1;
      const blockStart = i + 1;
      i++;
      while (i < len && depth > 0) {
        if (content[i] === '"') {
          i++;
          while (i < len && content[i] !== '"') {
            if (content[i] === '\\') i++;
            i++;
          }
        } else if (content[i] === '{') {
          depth++;
        } else if (content[i] === '}') {
          depth--;
        }
        i++;
      }

      const block = content.slice(blockStart, i - 1);
      if (/^\d+$/.test(key) && Number(key) >= 10 && !IGNORED_APP_IDS.has(key)) {
        const lastPlayed = Number(parseAcfField(block, 'LastPlayed') || '0');
        const playtimeMin = Number(parseAcfField(block, 'Playtime') || '0');
        if (lastPlayed > 0 || playtimeMin > 0 || block.includes('"cloud"')) {
          entries.push({ appId: key, lastPlayed, playtimeMin });
        }
      }
    } else if (content[i] === '"') {
      // Skip scalar value
      const valEnd = content.indexOf('"', i + 1);
      if (valEnd === -1) break;
      i = valEnd + 1;
    }
  }

  return entries;
}

export class LocalSteamAdapter implements SteamLibraryPort {
  private readonly steamDir: string;
  private readonly steamExe: string;
  private readonly cachePath: string;
  private appCache: Record<string, CachedAppInfo> = {};

  constructor(customSteamDir?: string) {
    const candidates = [
      customSteamDir,
      'C:\\Program Files (x86)\\Steam',
      'C:\\Program Files\\Steam',
    ].filter((p): p is string => Boolean(p));

    this.steamDir = candidates.find((p) => fs.existsSync(path.join(p, 'steam.exe'))) || candidates[0];
    this.steamExe = path.join(this.steamDir, 'steam.exe');
    this.cachePath = path.join(process.cwd(), 'steam-app-cache.json');
    this.loadCache();
  }

  isInstalled(): boolean {
    return fs.existsSync(this.steamExe);
  }

  private loadCache(): void {
    try {
      if (fs.existsSync(this.cachePath)) {
        this.appCache = JSON.parse(fs.readFileSync(this.cachePath, 'utf8')) as Record<
          string,
          CachedAppInfo
        >;
      }
    } catch {
      this.appCache = {};
    }
  }

  private saveCache(): void {
    try {
      fs.writeFileSync(this.cachePath, JSON.stringify(this.appCache, null, 2), 'utf8');
    } catch {
      // ignore cache write failure
    }
  }

  async isSteamRunning(): Promise<boolean> {
    try {
      const out = await runPs(
        `if (Get-Process -Name 'steam' -ErrorAction SilentlyContinue) { 'true' } else { 'false' }`
      );
      return out.trim().toLowerCase() === 'true';
    } catch {
      return false;
    }
  }

  async getAccounts(): Promise<SteamAccount[]> {
    const loginUsersPath = path.join(this.steamDir, 'config', 'loginusers.vdf');
    if (!fs.existsSync(loginUsersPath)) return [];

    let autoLoginUser = '';
    try {
      autoLoginUser = (
        await runPs(
          `(Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -ErrorAction SilentlyContinue).AutoLoginUser`
        )
      )
        .trim()
        .toLowerCase();
    } catch {
      // ignore
    }

    try {
      const content = fs.readFileSync(loginUsersPath, 'utf8');
      const regex = /"(7656\d+)"\s*\{([^}]+)\}/g;
      const accounts: SteamAccount[] = [];
      let m: RegExpExecArray | null;

      while ((m = regex.exec(content)) !== null) {
        const steamId64 = m[1];
        const block = m[2];
        const accountName = parseAcfField(block, 'AccountName');
        const personaName = parseAcfField(block, 'PersonaName') || accountName;
        const mostRecent = parseAcfField(block, 'MostRecent') === '1';
        if (!accountName) continue;

        let steam3Id = '';
        try {
          steam3Id = String(BigInt(steamId64) - STEAM64_BASE);
        } catch {
          steam3Id = '';
        }

        const isActive = autoLoginUser
          ? accountName.toLowerCase() === autoLoginUser
          : mostRecent;

        accounts.push({
          steamId64,
          steam3Id,
          accountName,
          personaName,
          isActive,
        });
      }

      if (accounts.length > 0 && !accounts.some((a) => a.isActive)) {
        accounts[0].isActive = true;
      }

      return accounts;
    } catch {
      return [];
    }
  }

  async switchAccount(accountName: string): Promise<void> {
    const cleanAcc = accountName.trim();
    if (!cleanAcc) throw new Error('Nombre de cuenta vacío');

    // 1. Update Windows registry AutoLoginUser + RememberPassword
    const safeAcc = cleanAcc.replace(/'/g, "''");
    await runPs(`
Set-ItemProperty -Path 'HKCU:\\Software\\Valve\\Steam' -Name 'AutoLoginUser' -Value '${safeAcc}' -ErrorAction SilentlyContinue
Set-ItemProperty -Path 'HKCU:\\Software\\Valve\\Steam' -Name 'RememberPassword' -Value 1 -Type DWord -ErrorAction SilentlyContinue
`);

    // 2. Update loginusers.vdf so Steam skips the blocking account picker
    const loginUsersPath = path.join(this.steamDir, 'config', 'loginusers.vdf');
    if (fs.existsSync(loginUsersPath)) {
      try {
        const raw = fs.readFileSync(loginUsersPath, 'utf8');
        const updated = raw.replace(/"(7656\d+)"(\s*\{[^}]+\})/g, (full, id: string, block: string) => {
          const acc = parseAcfField(block, 'AccountName');
          const isTarget = acc.toLowerCase() === cleanAcc.toLowerCase();
          let nextBlock = block;

          if (/"MostRecent"\s+"[^"]*"/i.test(nextBlock)) {
            nextBlock = nextBlock.replace(/"MostRecent"\s+"[^"]*"/i, `"MostRecent"\t\t"${isTarget ? '1' : '0'}"`);
          } else {
            nextBlock = nextBlock.replace(/\}$/, `\t\t"MostRecent"\t\t"${isTarget ? '1' : '0'}"\n\t}`);
          }

          if (/"AllowAutoLogin"\s+"[^"]*"/i.test(nextBlock)) {
            nextBlock = nextBlock.replace(/"AllowAutoLogin"\s+"[^"]*"/i, `"AllowAutoLogin"\t\t"${isTarget ? '1' : '0'}"`);
          } else if (isTarget) {
            nextBlock = nextBlock.replace(/\}$/, `\t\t"AllowAutoLogin"\t\t"1"\n\t}`);
          }

          return `"${id}"${nextBlock}`;
        });
        fs.writeFileSync(loginUsersPath, updated, 'utf8');
      } catch {
        // Keep going even if VDF is locked
      }
    }

    // 3. Restart or launch Steam directly into the selected profile
    const running = await this.isSteamRunning();
    if (running) {
      await this.shutdownSteam();
      // Wait up to 8s for steam.exe to exit cleanly
      await runPs(`
for ($i = 0; $i -lt 16; $i++) {
  if (-not (Get-Process -Name 'steam' -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 500
}
`, 10000);
    }

    await this.launchSteam();
  }

  private getLibraryFolders(): string[] {
    const folders = new Set<string>();
    if (fs.existsSync(this.steamDir)) {
      folders.add(this.steamDir);
    }

    const vdfPath = path.join(this.steamDir, 'steamapps', 'libraryfolders.vdf');
    if (fs.existsSync(vdfPath)) {
      const content = fs.readFileSync(vdfPath, 'utf8');
      const regex = /"path"\s+"([^"]+)"/gi;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(content)) !== null) {
        const normalized = m[1].replace(/\\\\/g, '\\');
        if (fs.existsSync(normalized)) {
          folders.add(normalized);
        }
      }
    }

    return Array.from(folders);
  }

  private getOwnedAppsFromUserdata(steam3Id?: string): LocalConfigAppEntry[] {
    const userdataDir = path.join(this.steamDir, 'userdata');
    if (!fs.existsSync(userdataDir)) return [];

    try {
      if (steam3Id) {
        const specific = path.join(userdataDir, steam3Id, 'config', 'localconfig.vdf');
        if (fs.existsSync(specific)) {
          return parseLocalConfigApps(fs.readFileSync(specific, 'utf8'));
        }
      }

      const accountDirs = fs
        .readdirSync(userdataDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^\d+$/.test(d.name))
        .map((d) => path.join(userdataDir, d.name, 'config', 'localconfig.vdf'))
        .filter((p) => fs.existsSync(p));

      if (accountDirs.length === 0) return [];

      accountDirs.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
      const content = fs.readFileSync(accountDirs[0], 'utf8');
      return parseLocalConfigApps(content);
    } catch {
      return [];
    }
  }

  private async resolveMissingNames(appIds: string[]): Promise<void> {
    const missing = appIds.filter((id) => !this.appCache[id]).slice(0, 35);
    if (missing.length === 0) return;

    let changed = false;
    // Query in small parallel batches of 5 to stay fast and polite to Steam Store API
    for (let i = 0; i < missing.length; i += 5) {
      const batch = missing.slice(i, i + 5);
      await Promise.all(
        batch.map(async (appId) => {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3500);
            const res = await fetch(
              `https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic`,
              { signal: controller.signal }
            );
            clearTimeout(timer);
            if (!res.ok) return;
            const json = (await res.json()) as Record<
              string,
              { success?: boolean; data?: { name?: string; type?: string } }
            >;
            const entry = json[appId];
            if (entry?.success && entry.data?.name) {
              this.appCache[appId] = {
                name: entry.data.name,
                type: entry.data.type || 'game',
              };
              changed = true;
            } else {
              this.appCache[appId] = { name: '', type: 'unknown' };
              changed = true;
            }
          } catch {
            // Skip transient errors without caching failure
          }
        })
      );
    }

    if (changed) {
      this.saveCache();
    }
  }

  async getInstalledGames(steam3Id?: string): Promise<SteamGame[]> {
    const libraries = this.getLibraryFolders();
    const gamesMap = new Map<string, SteamGame>();

    // 1. Installed games from all Steam library folders (C:, E:, etc.)
    for (const lib of libraries) {
      const steamappsDir = path.join(lib, 'steamapps');
      if (!fs.existsSync(steamappsDir)) continue;

      let entries: string[] = [];
      try {
        entries = fs.readdirSync(steamappsDir);
      } catch {
        continue;
      }

      for (const file of entries) {
        if (!file.startsWith('appmanifest_') || !file.endsWith('.acf')) continue;
        try {
          const content = fs.readFileSync(path.join(steamappsDir, file), 'utf8');
          const appId = parseAcfField(content, 'appid');
          const name = parseAcfField(content, 'name');
          const installDir = parseAcfField(content, 'installdir');
          if (!appId || !name || IGNORED_APP_IDS.has(appId)) continue;

          const sizeBytes = Number(parseAcfField(content, 'SizeOnDisk') || '0');
          const lastPlayed = Number(parseAcfField(content, 'LastPlayed') || '0');
          const stateFlags = Number(parseAcfField(content, 'StateFlags') || '4');
          const bytesDownloaded = Number(parseAcfField(content, 'BytesDownloaded') || '0');
          const bytesToDownload = Number(parseAcfField(content, 'BytesToDownload') || '0');
          const isFullyInstalled = stateFlags === 4;
          const isDownloading = !isFullyInstalled;
          const downloadPercent =
            isDownloading && bytesToDownload > 0
              ? Math.min(99, Math.max(0, Math.round((bytesDownloaded / bytesToDownload) * 100)))
              : isDownloading
                ? 0
                : undefined;
          const totalRefBytes = sizeBytes > 0 ? sizeBytes : bytesToDownload;
          const sizeGb = totalRefBytes > 0 ? (totalRefBytes / 1073741824).toFixed(1) : '0.0';

          // Update cache with known installed game name
          this.appCache[appId] = { name, type: 'game' };

          gamesMap.set(appId, {
            appId,
            name,
            installDir,
            libraryPath: lib,
            sizeGb,
            lastPlayed,
            playtimeMin: 0,
            headerImage: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`,
            installed: isFullyInstalled,
            downloading: isDownloading,
            downloadPercent,
            isRunning: false,
          });
        } catch {
          // Ignore unreadable manifest
        }
      }
    }

    // 2. Owned / previously played games from userdata localconfig.vdf
    const ownedEntries = this.getOwnedAppsFromUserdata(steam3Id).sort((a, b) => {
      if (b.lastPlayed !== a.lastPlayed) return b.lastPlayed - a.lastPlayed;
      return b.playtimeMin - a.playtimeMin;
    });

    const uninstalledIds: string[] = [];
    for (const entry of ownedEntries) {
      const existing = gamesMap.get(entry.appId);
      if (existing) {
        existing.playtimeMin = entry.playtimeMin;
        if (entry.lastPlayed > existing.lastPlayed) {
          existing.lastPlayed = entry.lastPlayed;
        }
      } else {
        uninstalledIds.push(entry.appId);
      }
    }

    await this.resolveMissingNames(uninstalledIds);

    for (const entry of ownedEntries) {
      if (gamesMap.has(entry.appId)) continue;
      const cached = this.appCache[entry.appId];
      if (!cached || !cached.name) continue;
      if (cached.type !== 'game' && cached.type !== 'demo') continue;

      gamesMap.set(entry.appId, {
        appId: entry.appId,
        name: cached.name,
        installDir: '',
        libraryPath: '',
        sizeGb: '',
        lastPlayed: entry.lastPlayed,
        playtimeMin: entry.playtimeMin,
        headerImage: `https://cdn.cloudflare.steamstatic.com/steam/apps/${entry.appId}/header.jpg`,
        installed: false,
        isRunning: false,
      });
    }

    return Array.from(gamesMap.values()).sort((a, b) => {
      if (a.installed !== b.installed) return a.installed ? -1 : 1;
      if (b.lastPlayed !== a.lastPlayed) return b.lastPlayed - a.lastPlayed;
      if (b.playtimeMin !== a.playtimeMin) return b.playtimeMin - a.playtimeMin;
      return a.name.localeCompare(b.name);
    });
  }

  async getRunningGames(games: SteamGame[]): Promise<RunningSteamGame[]> {
    const installedGames = games.filter((g) => g.installed && g.installDir);
    if (installedGames.length === 0) return [];

    try {
      const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -like '*\\steamapps\\common\\*' } | Select-Object ProcessId, Name, ExecutablePath | ConvertTo-Json -Compress
`;
      const raw = await runPs(ps);
      if (!raw) return [];

      const parsed = JSON.parse(raw) as
        | { ProcessId: number; Name: string; ExecutablePath: string }
        | Array<{ ProcessId: number; Name: string; ExecutablePath: string }>;
      const procs = Array.isArray(parsed) ? parsed : [parsed];

      const runningByAppId = new Map<string, RunningSteamGame>();

      for (const proc of procs) {
        const exeLower = (proc.ExecutablePath || '').toLowerCase();
        for (const game of installedGames) {
          const gameFolder = path
            .join(game.libraryPath, 'steamapps', 'common', game.installDir)
            .toLowerCase();
          if (exeLower.startsWith(gameFolder + '\\') || exeLower.startsWith(gameFolder + '/')) {
            if (!runningByAppId.has(game.appId)) {
              runningByAppId.set(game.appId, {
                appId: game.appId,
                name: game.name,
                pid: proc.ProcessId,
                processName: proc.Name,
              });
            }
            break;
          }
        }
      }

      return Array.from(runningByAppId.values());
    } catch {
      return [];
    }
  }

  async launchSteam(): Promise<void> {
    const safeExe = this.steamExe.replace(/'/g, "''");
    if (fs.existsSync(this.steamExe)) {
      await runPs(`Start-Process -FilePath '${safeExe}'`);
    } else {
      await runPs(`Start-Process 'steam://open/main'`);
    }
  }

  async openSteamUri(uri: string): Promise<void> {
    const safeUri = uri.replace(/'/g, "''");
    await runPs(`Start-Process '${safeUri}'`);
  }

  async launchGame(appId: string): Promise<void> {
    const cleanId = appId.replace(/[^0-9]/g, '');
    await this.openSteamUri(`steam://rungameid/${cleanId}`);
  }

  async getLibraryFoldersInfo(): Promise<SteamLibraryFolder[]> {
    const folders = this.getLibraryFolders();
    const result: SteamLibraryFolder[] = [];

    let volumeLabels: Record<string, string> = {};
    try {
      const rawJson = await runPs(
        `[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady } | ForEach-Object { @{ d = $_.Name.Substring(0,2).ToUpper(); l = $_.VolumeLabel } } | ConvertTo-Json -Compress`
      );
      if (rawJson) {
        const parsed = JSON.parse(rawJson) as
          | Array<{ d: string; l: string }>
          | { d: string; l: string };
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of arr) {
          if (item.d) volumeLabels[item.d.toUpperCase()] = (item.l || '').trim();
        }
      }
    } catch {
      // fallback to drive letter only
    }

    for (let i = 0; i < folders.length; i++) {
      const folderPath = folders[i];
      const driveMatch = folderPath.match(/^([A-Za-z]:)/);
      const drive = driveMatch ? driveMatch[1].toUpperCase() : 'C:';
      let freeGb = 0;
      let totalGb = 0;
      try {
        const st = fs.statfsSync(folderPath);
        freeGb = Math.round(((st.bavail * st.bsize) / 1024 ** 3) * 10) / 10;
        totalGb = Math.round(((st.blocks * st.bsize) / 1024 ** 3) * 10) / 10;
      } catch {
        // ignore statfs failure
      }
      const volName = volumeLabels[drive];
      result.push({
        index: i,
        path: folderPath,
        drive,
        label: volName ? `${volName} (${drive})` : `Disco (${drive})`,
        freeGb,
        totalGb,
      });
    }

    return result;
  }

  async installGame(appId: string, libraryIndex?: number): Promise<void> {
    const cleanId = appId.replace(/[^0-9]/g, '');
    await this.openSteamUri(`steam://install/${cleanId}`);

    if (typeof libraryIndex === 'number' && Number.isFinite(libraryIndex) && libraryIndex >= 0) {
      const idx = Math.min(10, Math.max(0, Math.floor(libraryIndex)));
      const ps = `
$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class SteamModalInstaller {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT pt);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);

  private static IntPtr FindMainSteamWindow() {
    IntPtr best = IntPtr.Zero;
    int bestArea = 0;
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      try {
        var proc = Process.GetProcessById((int)pid);
        var pn = proc.ProcessName.ToLowerInvariant();
        if (pn != "steamwebhelper" && pn != "steam") return true;
      } catch { return true; }

      var cb = new StringBuilder(128);
      GetClassName(hWnd, cb, cb.Capacity);
      if (cb.ToString() != "SDL_app") return true;

      RECT r;
      if (!GetWindowRect(hWnd, out r)) return true;
      int w = r.Right - r.Left;
      int h = r.Bottom - r.Top;
      if (w >= 700 && h >= 500 && (w * h) > bestArea) {
        bestArea = w * h;
        best = hWnd;
      }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  private static void ClickAt(int x, int y) {
    SetCursorPos(x, y);
    Thread.Sleep(70);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    Thread.Sleep(35);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }

  public static void Run(int driveIndex) {
    SetProcessDPIAware();
    IntPtr steamWin = IntPtr.Zero;
    for (int i = 0; i < 15; i++) {
      steamWin = FindMainSteamWindow();
      if (steamWin != IntPtr.Zero) break;
      Thread.Sleep(200);
    }
    if (steamWin == IntPtr.Zero) return;

    if (IsIconic(steamWin)) ShowWindow(steamWin, 9);
    // Permitir SetForegroundWindow desde proceso en segundo plano
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(steamWin);
    Thread.Sleep(450);

    // Esperar hasta 6s a que el modal centrado "Install" aparezca dentro de la ventana de Steam
    int clickDriveX = -99999, clickDriveY = -99999;
    int clickBtnX = -99999, clickBtnY = -99999;

    for (int attempt = 0; attempt < 24; attempt++) {
      SetForegroundWindow(steamWin);
      RECT r;
      if (!GetWindowRect(steamWin, out r)) { Thread.Sleep(250); continue; }
      int w = r.Right - r.Left;
      int hgt = r.Bottom - r.Top;
      if (w < 700 || hgt < 500) { Thread.Sleep(250); continue; }

      using (var bmp = new Bitmap(w, hgt)) {
        using (var g = Graphics.FromImage(bmp)) {
          g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(w, hgt));
        }

        int cx = w / 2;
        int cy = hgt / 2;
        // Verificar backdrop oscurecido del modal de Steam alrededor
        var bgTop = bmp.GetPixel(cx, 75);
        var bgLeft = bmp.GetPixel(65, cy);
        bool isDimmed = (bgTop.R < 22 && bgTop.G < 22 && bgTop.B < 26) &&
                        (bgLeft.R < 22 && bgLeft.G < 22 && bgLeft.B < 26);
        if (!isDimmed) { Thread.Sleep(250); continue; }

        int tE = -1, bE = -1, lE = -1, rE = -1;
        for (int y = 60; y < hgt - 40; y++) {
          var c = bmp.GetPixel(cx, y);
          if (c.R > 25 && c.G > 25 && c.B > 30) { tE = y; break; }
        }
        for (int y = hgt - 40; y > 60; y--) {
          var c = bmp.GetPixel(cx, y);
          if (c.R > 25 && c.G > 25 && c.B > 30) { bE = y; break; }
        }
        if (tE < 0 || bE < 0 || (bE - tE) < 280) { Thread.Sleep(250); continue; }

        int midY = (tE + bE) / 2;
        for (int x = 40; x < w - 40; x++) {
          var c = bmp.GetPixel(x, midY);
          if (c.R > 25 && c.G > 25 && c.B > 30) { lE = x; break; }
        }
        for (int x = w - 40; x > 40; x--) {
          var c = bmp.GetPixel(x, midY);
          if (c.R > 25 && c.G > 25 && c.B > 30) { rE = x; break; }
        }
        int mW = rE - lE;
        int mH = bE - tE;
        if (mW < 400 || mW > 950 || mH < 280 || mH > 820) { Thread.Sleep(250); continue; }

        // Detectar botón azul "Install" en la franja inferior izquierda del modal
        long sumX = 0, sumY = 0, cnt = 0;
        for (int y = bE - 90; y < bE - 15; y += 2) {
          for (int x = lE + 35; x < lE + (int)(mW * 0.56); x += 4) {
            var c = bmp.GetPixel(x, y);
            if (c.B > 165 && (c.B - c.R) > 65) {
              sumX += x; sumY += y; cnt++;
            }
          }
        }
        if (cnt < 80) { Thread.Sleep(250); continue; }

        // Detectar tarjetas de discos dentro del modal
        int sampleX = lE + (int)(mW * 0.45);
        var rows = new List<int>();
        int inRowStart = -1;
        for (int y = tE + (int)(mH * 0.38); y < bE - 85; y++) {
          var c = bmp.GetPixel(sampleX, y);
          bool isCard = (c.B > 180 && (c.B - c.R) > 80) || (c.R >= 55 && c.G >= 60 && c.B >= 72);
          if (isCard) {
            if (inRowStart < 0) inRowStart = y;
          } else {
            if (inRowStart >= 0 && (y - inRowStart) >= 24) {
              rows.Add((inRowStart + y) / 2);
            }
            inRowStart = -1;
          }
        }
        if (inRowStart >= 0 && (bE - 85 - inRowStart) >= 24) {
          rows.Add((inRowStart + bE - 85) / 2);
        }

        int chosenLocalY;
        if (rows.Count > 0) {
          int safeIdx = Math.Min(driveIndex, rows.Count - 1);
          chosenLocalY = rows[safeIdx];
        } else {
          chosenLocalY = tE + (int)(mH * 0.555) + (driveIndex * 54);
        }

        clickDriveX = r.Left + sampleX;
        clickDriveY = r.Top + chosenLocalY;
        clickBtnX = r.Left + (int)(sumX / cnt);
        clickBtnY = r.Top + (int)(sumY / cnt);
        break;
      }
    }

    if (clickBtnX == -99999) return;

    POINT orig;
    GetCursorPos(out orig);

    // 1. Seleccionar el disco elegido
    ClickAt(clickDriveX, clickDriveY);
    Thread.Sleep(320);

    // 2. Pulsar el botón azul "Install"
    ClickAt(clickBtnX, clickBtnY);
    Thread.Sleep(120);

    SetCursorPos(orig.X, orig.Y);
  }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing
[SteamModalInstaller]::Run(${idx})
`;
      runPs(ps, 18000).catch((err) => {
        console.error('[Steam] Error en SteamModalInstaller:', err);
      });
    }
  }

  async closeGame(appId: string, games: SteamGame[]): Promise<{ closed: boolean; count: number }> {
    const game = games.find((g) => g.appId === appId);
    if (!game || !game.installDir) {
      return { closed: false, count: 0 };
    }

    const gameFolder = path
      .join(game.libraryPath, 'steamapps', 'common', game.installDir)
      .replace(/'/g, "''");

    const ps = `
$folder = '${gameFolder}'.ToLower()
$procs = Get-CimInstance Win32_Process | Where-Object {
  $_.ExecutablePath -and $_.ExecutablePath.ToLower().StartsWith($folder + '\\')
}
$count = 0
foreach ($p in $procs) {
  $count++
  try {
    $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
    if ($gp) {
      $null = $gp.CloseMainWindow()
    }
  } catch {}
}
if ($count -gt 0) {
  Start-Sleep -Milliseconds 1500
  foreach ($p in $procs) {
    try {
      Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    } catch {}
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

  async shutdownSteam(): Promise<void> {
    if (fs.existsSync(this.steamExe)) {
      const safeExe = this.steamExe.replace(/'/g, "''");
      await runPs(`Start-Process -FilePath '${safeExe}' -ArgumentList '-shutdown'`);
    } else {
      await runPs(`Stop-Process -Name 'steam' -ErrorAction SilentlyContinue`);
    }
  }

  async getFriends(steamId64: string): Promise<SteamFriend[]> {
    const cleanId = steamId64.replace(/[^0-9]/g, '');
    if (!cleanId) return [];

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(`https://steamcommunity.com/profiles/${cleanId}/friends/`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];

      const html = await res.text();
      const blocks = html.split('class="selectable friend_block_v2 ');
      const friends: SteamFriend[] = [];

      for (let i = 1; i < blocks.length; i++) {
        const chunk = blocks[i].slice(0, 1800);
        const idMatch = chunk.match(/data-steamid="(\d+)"/);
        if (!idMatch) continue;
        const friendId = idMatch[1];

        const status: SteamFriendStatus = chunk.startsWith('persona in-game')
          ? 'in-game'
          : chunk.startsWith('persona online')
            ? 'online'
            : 'offline';

        const avatarMatch = chunk.match(/player_avatar[\s\S]*?<img\s+src="([^"]+)"/i);
        const avatar = avatarMatch ? avatarMatch[1] : '';

        const contentMatch = chunk.match(
          /friend_block_content">([\s\S]*?)<br\s*\/?>[\s\S]*?friend_small_text">([\s\S]*?)<\/span>/i
        );
        const decode = (s: string) =>
          s
            .replace(/<[^>]+>/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/\s+/g, ' ')
            .trim();

        const name = contentMatch ? decode(contentMatch[1]) : `Usuario ${friendId.slice(-4)}`;
        const rawStatusText = contentMatch ? decode(contentMatch[2]) : '';
        const statusText =
          rawStatusText ||
          (status === 'in-game' ? 'Jugando' : status === 'online' ? 'En línea' : 'Desconectado');

        friends.push({
          steamId64: friendId,
          name,
          avatar,
          status,
          statusText,
        });
      }

      const rank: Record<SteamFriendStatus, number> = { 'in-game': 0, online: 1, offline: 2 };
      return friends.sort((a, b) => {
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        return a.name.localeCompare(b.name);
      });
    } catch {
      return [];
    }
  }

  async openFriendChat(steamId64: string): Promise<void> {
    const cleanId = steamId64.replace(/[^0-9]/g, '');
    if (!cleanId) throw new Error('SteamID inválido');
    await this.openSteamUri(`steam://friends/message/${cleanId}`);
  }

  async sendFriendMessage(steamId64: string, message: string): Promise<void> {
    const cleanId = steamId64.replace(/[^0-9]/g, '');
    if (!cleanId) throw new Error('SteamID inválido');
    const b64 = Buffer.from(message, 'utf8').toString('base64');

    // Opens the exact friend chat window in Steam, focuses it, pastes UTF-8 text and sends Enter
    const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class SteamChatSender {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void PasteAndSend() {
    Thread.Sleep(700);
    // Ctrl + V
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x56, 0, 0, UIntPtr.Zero);
    keybd_event(0x56, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
    Thread.Sleep(150);
    // Enter
    keybd_event(0x0D, 0, 0, UIntPtr.Zero);
    keybd_event(0x0D, 0, 2, UIntPtr.Zero);
  }
}
"@
$bytes = [System.Convert]::FromBase64String('${b64}')
$text = [System.Text.Encoding]::UTF8.GetString($bytes)
Set-Clipboard -Value $text
Start-Process 'steam://friends/message/${cleanId}'
[SteamChatSender]::PasteAndSend()
`;
    await runPs(ps, 10000);
  }
}
