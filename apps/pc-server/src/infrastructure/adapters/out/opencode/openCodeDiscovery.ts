import fs from 'fs';
import path from 'path';
import { execFile, execFileSync, type ChildProcess } from 'child_process';
import { isSafeLocalExecutablePath } from '../../../utils/urlSecurity.js';
import { normalizeUrl } from './openCodeUtils.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

export interface ServiceJsonCache {
  mtimeMs: number;
  password: string;
  url: string;
}

export function readOpenCodeServiceJson(
  homeDir: string,
  cache: ServiceJsonCache | null
): { password: string; url: string; cache: ServiceJsonCache | null } {
  const filePath = path.join(homeDir, '.config', 'opencode', 'service.json');
  try {
    const stat = fs.statSync(filePath);
    if (cache && cache.mtimeMs === stat.mtimeMs) {
      return { password: cache.password, url: cache.url, cache };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Raw;
    const password = typeof parsed.password === 'string' ? parsed.password : '';
    let url = '';
    if (typeof parsed.url === 'string') url = normalizeUrl(parsed.url);
    else if (typeof parsed.address === 'string') url = normalizeUrl(parsed.address);
    else if (typeof parsed.port === 'number') {
      url = normalizeUrl(
        `http://${typeof parsed.host === 'string' ? parsed.host : '127.0.0.1'}:${parsed.port}`
      );
    }
    const nextCache: ServiceJsonCache = { mtimeMs: stat.mtimeMs, password, url };
    return { password, url, cache: nextCache };
  } catch {
    return { password: '', url: '', cache };
  }
}

export function discoverOpenCodeProcessPorts(): Promise<number[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const script =
    "$ErrorActionPreference='SilentlyContinue'; Get-Process -Name 'opencode-cli','opencode-desktop','opencode' -ErrorAction SilentlyContinue | ForEach-Object { Get-NetTCPConnection -OwningProcess $_.Id -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort } | Sort-Object -Unique; exit 0";
  return new Promise<number[]>((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { timeout: 2500, windowsHide: true, maxBuffer: 64 * 1024 },
      (_err, stdout) => {
        const parsed = String(stdout || '')
          .split(/\r?\n/)
          .map((l) => Number(l.trim()))
          .filter((n) => Number.isInteger(n) && n > 0 && n <= 65535);
        resolve(Array.from(new Set(parsed)));
      }
    );
  });
}

export function resolveOpenCodeExe(homeDir: string): string | null {
  const candidates: string[] = [];
  if (process.env.OPENCODE_BIN) candidates.push(process.env.OPENCODE_BIN);
  if (process.env.APPDATA) {
    candidates.push(
      path.join(process.env.APPDATA, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe')
    );
  }
  if (process.env.LOCALAPPDATA) {
    candidates.push(
      path.join(process.env.LOCALAPPDATA, 'Programs', '@opencode-aidesktop', 'opencode-cli.exe')
    );
  }
  candidates.push(path.join(homeDir, '.opencode', 'bin', 'opencode.exe'));
  for (const c of candidates) {
    try {
      const safe = isSafeLocalExecutablePath(c);
      if (safe) return safe;
    } catch {
      // ignore missing path
    }
  }
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('where.exe', ['opencode'], {
        encoding: 'utf8',
        timeout: 2000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }) as string;
      for (const line of out.split(/\r?\n/)) {
        const safe = isSafeLocalExecutablePath(line.trim());
        if (safe) return safe;
      }
    } catch {
      // ignore lookup failure
    }
  }
  return null;
}

export function resolveOpenCodeDesktopExe(): string | null {
  const candidates: string[] = [];
  if (process.env.LOCALAPPDATA) {
    candidates.push(
      path.join(process.env.LOCALAPPDATA, 'Programs', '@opencode-aidesktop', 'opencode-desktop.exe')
    );
  }
  if (process.env.ProgramFiles) {
    candidates.push(path.join(process.env.ProgramFiles, 'OpenCode', 'opencode-desktop.exe'));
  }
  for (const c of candidates) {
    try {
      const safe = isSafeLocalExecutablePath(c);
      if (safe) return safe;
    } catch {
      // ignore missing path
    }
  }
  return null;
}

export function stopOpenCodeChild(child: ChildProcess | null): void {
  if (!child || !child.pid) return;
  try {
    child.kill();
  } catch {
    // ignore kill error
  }
  if (process.platform === 'win32') {
    try {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } catch {
      // ignore taskkill error
    }
  }
}
