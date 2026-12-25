import fs from 'fs';
import path from 'path';
import type {
  RunningSteamGame,
  SteamAccount,
  SteamFriend,
  SteamGame,
  SteamLibraryFolder,
} from '@artag/contracts';
import type { SteamLibraryPort } from '../../../../domain/ports/out/SteamLibraryPort.js';
import { fetchSteamFriends } from './steamFriends.js';
import {
  buildSteamChatSenderScript,
  buildSteamModalInstallerScript,
} from './steamInstaller.js';
import {
  IGNORED_APP_IDS,
  STEAM64_BASE,
  parseAcfField,
  parseLocalConfigApps,
  runSteamPs,
  type CachedAppInfo,
  type LocalConfigAppEntry,
} from './steamVdfUtils.js';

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
      const out = await runSteamPs(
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
        await runSteamPs(
          `(Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -ErrorAction SilentlyContinue).AutoLoginUser`
        )
      )
        .trim()
        .toLowerCase();
    } catch {
      // ignore registry read error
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

        accounts.push({
          steamId64,
          steam3Id,
          accountName,
          personaName,
          isActive: autoLoginUser ? accountName.toLowerCase() === autoLoginUser : mostRecent,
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

    const safeAcc = cleanAcc.replace(/'/g, "''");
    await runSteamPs(`
Set-ItemProperty -Path 'HKCU:\\Software\\Valve\\Steam' -Name 'AutoLoginUser' -Value '${safeAcc}' -ErrorAction SilentlyContinue
Set-ItemProperty -Path 'HKCU:\\Software\\Valve\\Steam' -Name 'RememberPassword' -Value 1 -Type DWord -ErrorAction SilentlyContinue
`);

    const loginUsersPath = path.join(this.steamDir, 'config', 'loginusers.vdf');
    if (fs.existsSync(loginUsersPath)) {
      try {
        const raw = fs.readFileSync(loginUsersPath, 'utf8');
        const updated = raw.replace(/"(7656\d+)"(\s*\{[^}]+\})/g, (_full, id: string, block: string) => {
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
        // continue if VDF is locked
      }
    }

    if (await this.isSteamRunning()) {
      await this.shutdownSteam();
      await runSteamPs(`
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
    if (fs.existsSync(this.steamDir)) folders.add(this.steamDir);

    const vdfPath = path.join(this.steamDir, 'steamapps', 'libraryfolders.vdf');
    if (fs.existsSync(vdfPath)) {
      const content = fs.readFileSync(vdfPath, 'utf8');
      const regex = /"path"\s+"([^"]+)"/gi;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(content)) !== null) {
        const normalized = m[1].replace(/\\\\/g, '\\');
        if (fs.existsSync(normalized)) folders.add(normalized);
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
      return parseLocalConfigApps(fs.readFileSync(accountDirs[0], 'utf8'));
    } catch {
      return [];
    }
  }

  private async resolveMissingNames(appIds: string[]): Promise<void> {
    const missing = appIds.filter((id) => !this.appCache[id]).slice(0, 35);
    if (missing.length === 0) return;

    let changed = false;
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
            this.appCache[appId] =
              entry?.success && entry.data?.name
                ? { name: entry.data.name, type: entry.data.type || 'game' }
                : { name: '', type: 'unknown' };
            changed = true;
          } catch {
            // skip transient error without caching
          }
        })
      );
    }

    if (changed) this.saveCache();
  }

  async getInstalledGames(steam3Id?: string): Promise<SteamGame[]> {
    const libraries = this.getLibraryFolders();
    const gamesMap = new Map<string, SteamGame>();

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

          this.appCache[appId] = { name, type: 'game' };
          gamesMap.set(appId, {
            appId,
            name,
            installDir,
            libraryPath: lib,
            sizeGb: totalRefBytes > 0 ? (totalRefBytes / 1073741824).toFixed(1) : '0.0',
            lastPlayed,
            playtimeMin: 0,
            headerImage: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`,
            installed: isFullyInstalled,
            downloading: isDownloading,
            downloadPercent,
            isRunning: false,
          });
        } catch {
          // ignore unreadable manifest
        }
      }
    }

    const ownedEntries = this.getOwnedAppsFromUserdata(steam3Id).sort((a, b) =>
      b.lastPlayed !== a.lastPlayed ? b.lastPlayed - a.lastPlayed : b.playtimeMin - a.playtimeMin
    );

    const uninstalledIds: string[] = [];
    for (const entry of ownedEntries) {
      const existing = gamesMap.get(entry.appId);
      if (existing) {
        existing.playtimeMin = entry.playtimeMin;
        if (entry.lastPlayed > existing.lastPlayed) existing.lastPlayed = entry.lastPlayed;
      } else {
        uninstalledIds.push(entry.appId);
      }
    }

    await this.resolveMissingNames(uninstalledIds);

    for (const entry of ownedEntries) {
      if (gamesMap.has(entry.appId)) continue;
      const cached = this.appCache[entry.appId];
      if (!cached || !cached.name || (cached.type !== 'game' && cached.type !== 'demo')) continue;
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
      const raw = await runSteamPs(`
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -like '*\\steamapps\\common\\*' } | Select-Object ProcessId, Name, ExecutablePath | ConvertTo-Json -Compress
`);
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
    if (fs.existsSync(this.steamExe)) {
      await runSteamPs(`Start-Process -FilePath '${this.steamExe.replace(/'/g, "''")}'`);
    } else {
      await runSteamPs(`Start-Process 'steam://open/main'`);
    }
  }

  async openSteamUri(uri: string): Promise<void> {
    await runSteamPs(`Start-Process '${uri.replace(/'/g, "''")}'`);
  }

  async launchGame(appId: string): Promise<void> {
    await this.openSteamUri(`steam://rungameid/${appId.replace(/[^0-9]/g, '')}`);
  }

  async getLibraryFoldersInfo(): Promise<SteamLibraryFolder[]> {
    const folders = this.getLibraryFolders();
    const volumeLabels: Record<string, string> = {};
    try {
      const rawJson = await runSteamPs(
        `[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady } | ForEach-Object { @{ d = $_.Name.Substring(0,2).ToUpper(); l = $_.VolumeLabel } } | ConvertTo-Json -Compress`
      );
      if (rawJson) {
        const parsed = JSON.parse(rawJson) as Array<{ d: string; l: string }> | { d: string; l: string };
        for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
          if (item.d) volumeLabels[item.d.toUpperCase()] = (item.l || '').trim();
        }
      }
    } catch {
      // fallback to drive letter only
    }

    return folders.map((folderPath, index) => {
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
      return {
        index,
        path: folderPath,
        drive,
        label: volName ? `${volName} (${drive})` : `Disco (${drive})`,
        freeGb,
        totalGb,
      };
    });
  }

  async installGame(appId: string, libraryIndex?: number): Promise<void> {
    await this.openSteamUri(`steam://install/${appId.replace(/[^0-9]/g, '')}`);
    if (typeof libraryIndex === 'number' && Number.isFinite(libraryIndex) && libraryIndex >= 0) {
      runSteamPs(buildSteamModalInstallerScript(libraryIndex), 18000).catch((err) => {
        console.error('[Steam] Error en SteamModalInstaller:', err);
      });
    }
  }

  async closeGame(appId: string, games: SteamGame[]): Promise<{ closed: boolean; count: number }> {
    const game = games.find((g) => g.appId === appId);
    if (!game || !game.installDir) return { closed: false, count: 0 };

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
      const count = Number((await runSteamPs(ps, 10000)).trim()) || 0;
      return { closed: count > 0, count };
    } catch {
      return { closed: false, count: 0 };
    }
  }

  async shutdownSteam(): Promise<void> {
    if (fs.existsSync(this.steamExe)) {
      await runSteamPs(`Start-Process -FilePath '${this.steamExe.replace(/'/g, "''")}' -ArgumentList '-shutdown'`);
    } else {
      await runSteamPs(`Stop-Process -Name 'steam' -ErrorAction SilentlyContinue`);
    }
  }

  async getFriends(steamId64: string): Promise<SteamFriend[]> {
    return fetchSteamFriends(steamId64);
  }

  async openFriendChat(steamId64: string): Promise<void> {
    const cleanId = steamId64.replace(/[^0-9]/g, '');
    if (!cleanId) throw new Error('SteamID inválido');
    await this.openSteamUri(`steam://friends/message/${cleanId}`);
  }

  async sendFriendMessage(steamId64: string, message: string): Promise<void> {
    const cleanId = steamId64.replace(/[^0-9]/g, '');
    if (!cleanId) throw new Error('SteamID inválido');
    await runSteamPs(buildSteamChatSenderScript(cleanId, message), 10000);
  }
}
