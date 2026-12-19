import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import AdmZip from 'adm-zip';
import type { InstalledMod, ModSearchResult, ModSource } from '@artag/contracts';
import type {
  ModDownloadInfo,
  ModGameContext,
  ModInstallOptions,
  ModInstallProgress,
  ModsPort,
  ModSearchOutcome,
  ModSearchQuery,
} from '../../../../domain/ports/out/ModsPort.js';
import {
  MAX_DIRECT_URL_LENGTH,
  validateCustomSubdir,
} from '../../../../application/services/GameModsService.js';

const GAME_BANANA_API = 'https://gamebanana.com/apiv11';
const USER_AGENT = 'ArtagStreamDeck/2.2.0 (Windows; mod browser)';
const MAX_DOWNLOAD_BYTES = 1_500_000_000;
const MAX_EXTRACT_BYTES = 1_500_000_000;
const MAX_ARCHIVE_FILES = 20_000;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;

interface StoredBackup {
  file: string;
  backup: string;
}

interface StoredInstalledMod extends InstalledMod {
  files: string[];
  backups: StoredBackup[];
}

interface ModManifest {
  version: 1;
  installed: Record<string, StoredInstalledMod[]>;
}

interface ResolvedGameBananaGame {
  id: string;
  name: string;
}

type ArchiveKind = 'zip' | 'rar' | '7z' | 'single';

interface ExtractEntry {
  rel: string;
  data?: Buffer;
  sourcePath?: string;
}

interface ArchivePlanEntry {
  rel: string;
  size: number;
}

interface ExternalExtractor {
  exe: string;
  kind: '7z' | 'winrar' | 'unrar';
}

interface LocalModsAdapterOptions {
  manifestPath?: string;
  cacheRoot?: string;
  backupsRoot?: string;
}

function cleanFileName(name: string): string {
  const base = path.basename(String(name || 'mod.zip').replace(/[\\/]+/g, '/'));
  const cleaned = base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim();
  return cleaned || 'mod.zip';
}

function normalizeArchivePath(raw: string): string | null {
  let clean = raw.replace(/\\/g, '/').trim();
  while (clean.startsWith('./')) clean = clean.slice(2);
  if (!clean || clean.includes('\u0000')) return null;
  if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean)) return null;
  const parts: string[] = [];
  for (const part of clean.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') return null;
    parts.push(part);
  }
  if (parts.length === 0) return null;
  return parts.join('/');
}

function stripModsPrefix(rel: string): string {
  const parts = rel.split('/');
  if (parts.length > 1 && parts[0].toLowerCase() === 'mods') {
    return parts.slice(1).join('/');
  }
  return rel;
}

function resolveInside(root: string, relative: string): string {
  const base = path.resolve(root);
  const target = path.resolve(base, relative.split('/').join(path.sep));
  const baseCmp = process.platform === 'win32' ? base.toLowerCase() : base;
  const targetCmp = process.platform === 'win32' ? target.toLowerCase() : target;
  if (targetCmp !== baseCmp && !targetCmp.startsWith(baseCmp + path.sep)) {
    throw new Error(`Ruta fuera de la carpeta permitida: ${relative}`);
  }
  return target;
}

function isPathInside(root: string, candidate: string): boolean {
  const base = path.resolve(root);
  const target = path.resolve(candidate);
  const baseCmp = process.platform === 'win32' ? base.toLowerCase() : base;
  const targetCmp = process.platform === 'win32' ? target.toLowerCase() : target;
  return targetCmp === baseCmp || targetCmp.startsWith(baseCmp + path.sep);
}

function stripHtml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function coreGameName(value: string): string {
  const withoutBundleNoise = normalizeName(value)
    .replace(/\bdouble\s+pack\b/g, ' ')
    .replace(/\bbundle\b/g, ' ');
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of withoutBundleNoise.split(' ').filter(Boolean)) {
    if (seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens.join(' ');
}

const PORT_DESCRIPTOR_TOKENS = new Set([
  'pc',
  'port',
  'recomp',
  'recompiled',
  'switch',
  'wii',
  'u',
  'gamecube',
  'windows',
  'ps2',
  'ps3',
  'ps4',
  'ps5',
  'xbox',
  '360',
  'one',
  'series',
]);

function extractParenthetical(value: string): string | null {
  const match = value.trim().match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  return match ? match[2] : null;
}

/**
 * Acepta una ficha de GameBanana cuyo paréntesis describe el mismo título base
 * seguido solo de plataforma/port (p. ej. "Dusklight (The Legend of Zelda:
 * Twilight Princess PC Port)"), pero rechaza secuelas/remakes como
 * "Final Fantasy VII Remake" al buscar "Final Fantasy VII".
 */
function parentheticalMatchesTitle(input: string, candidate: string): boolean {
  const parenthetical = extractParenthetical(candidate);
  if (!parenthetical) return false;
  const base = normalizeName(input);
  const inside = normalizeName(parenthetical);
  if (!base || !inside) return false;
  if (inside === base) return true;
  if (!inside.startsWith(`${base} `)) return false;
  const rest = inside.slice(base.length).trim().split(' ').filter(Boolean);
  return rest.length > 0 && rest.every((token) => PORT_DESCRIPTOR_TOKENS.has(token));
}

function hasParentheticalPortSuffix(alias: string, candidate: string): boolean {
  const a = alias.trim().toLowerCase().replace(/\s+/g, ' ');
  const c = candidate.trim().toLowerCase().replace(/\s+/g, ' ');
  if (a.length < 3 || !c.startsWith(`${a} `)) return false;
  const rest = c.slice(a.length).trim();
  return rest.length >= 4 && rest.startsWith('(') && rest.endsWith(')');
}

/**
 * Resolución deliberadamente estricta: solo acepta coincidencia exacta del nombre
 * normalizado, un alias de port con sufijo entre paréntesis (p. ej.
 * "Dusklight (The Legend of Zelda: Twilight Princess PC Port)"), el título base
 * dentro de un paréntesis de port/plataforma, o variantes de bundle con palabras
 * duplicadas ("Double Pack"). Nunca acepta coincidencias parciales como
 * "Final Fantasy VIII" -> "Final Fantasy X".
 */
function scoreGameName(input: string, candidate: string): number {
  const a = normalizeName(input);
  const b = normalizeName(candidate);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (hasParentheticalPortSuffix(input, candidate)) return 95;
  if (parentheticalMatchesTitle(input, candidate)) return 93;
  const coreA = coreGameName(input);
  const coreB = coreGameName(candidate);
  if (coreA && coreA === coreB && coreA.split(' ').length >= 2) return 92;
  return 0;
}

function mapGameBananaImage(media: unknown): string {
  if (!media || typeof media !== 'object') return '';
  const images = (media as { _aImages?: unknown })._aImages;
  if (!Array.isArray(images)) return '';
  for (const img of images) {
    if (!img || typeof img !== 'object') continue;
    const rec = img as Record<string, unknown>;
    const base = typeof rec._sBaseUrl === 'string' ? rec._sBaseUrl.replace(/\/+$/, '') : '';
    const file =
      (typeof rec._sFile530 === 'string' && rec._sFile530) ||
      (typeof rec._sFile800 === 'string' && rec._sFile800) ||
      (typeof rec._sFile220 === 'string' && rec._sFile220) ||
      (typeof rec._sFile === 'string' && rec._sFile) ||
      '';
    if (base && file) return `${base}/${file}`;
  }
  return '';
}

function numOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function gameIdOf(record: Record<string, unknown>): string {
  const game = record._aGame;
  if (!game || typeof game !== 'object') return '';
  const id = (game as Record<string, unknown>)._idRow;
  return id != null && /^\d+$/.test(String(id)) ? String(id) : '';
}

function mapGameBananaResult(raw: unknown, fallbackGameName?: string): ModSearchResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const id = rec._idRow != null ? String(rec._idRow) : '';
  if (!/^\d+$/.test(id)) return null;
  const name = typeof rec._sName === 'string' && rec._sName.trim() ? rec._sName.trim() : `Mod ${id}`;
  const submitter = rec._aSubmitter as Record<string, unknown> | undefined;
  const author =
    submitter && typeof submitter._sName === 'string' && submitter._sName.trim()
      ? submitter._sName.trim()
      : 'Desconocido';
  const game = rec._aGame as Record<string, unknown> | undefined;
  const gameName =
    game && typeof game._sName === 'string' && game._sName.trim()
      ? game._sName.trim()
      : fallbackGameName;
  const tags = Array.isArray(rec._aTags)
    ? rec._aTags.filter((t): t is string => typeof t === 'string')
    : [];
  const rawSummary =
    (typeof rec._sText === 'string' && rec._sText) ||
    (typeof rec._sDescription === 'string' && rec._sDescription) ||
    tags.join(' · ');
  const summary = stripHtml(rawSummary).slice(0, 190);
  const pageUrl =
    typeof rec._sProfileUrl === 'string' && rec._sProfileUrl.startsWith('https://gamebanana.com/')
      ? rec._sProfileUrl
      : `https://gamebanana.com/mods/${id}`;
  return {
    id,
    source: 'gamebanana',
    name,
    author,
    summary,
    imageUrl: mapGameBananaImage(rec._aPreviewMedia),
    pageUrl,
    downloads: numOrUndefined(rec._nDownloadCount),
    likes: numOrUndefined(rec._nLikeCount),
    views: numOrUndefined(rec._nViewCount),
    version: typeof rec._sVersion === 'string' && rec._sVersion.trim() ? rec._sVersion.trim() : undefined,
    gameName,
  };
}

function stripHostBrackets(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '');
}

function isBlockedDirectHost(hostname: string): boolean {
  const host = stripHostBrackets(hostname);
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (host.includes(':')) {
    // IPv6: bloquea loopback, link-local y unique local (fc00::/7)
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
    return false;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (!host.includes('.')) return true;
  return false;
}

function validateDirectDownloadUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string') throw new Error('URL de descarga inválida');
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('Pega la URL directa de descarga (HTTPS)');
  if (trimmed.length > MAX_DIRECT_URL_LENGTH) throw new Error('La URL es demasiado larga');
  if (/\s/.test(trimmed)) throw new Error('La URL no puede contener espacios');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL de descarga inválida');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('La URL directa debe usar HTTPS');
  }
  if (parsed.username || parsed.password) {
    throw new Error('La URL no puede incluir usuario o contraseña');
  }
  if (isBlockedDirectHost(parsed.hostname)) {
    throw new Error(`Host no permitido para descarga directa: ${parsed.hostname}`);
  }
  return parsed.toString();
}

function encodeDirectId(url: string): string {
  return `u_${Buffer.from(url, 'utf8').toString('base64url')}`;
}

function decodeDirectId(modId: string): string {
  if (!modId.startsWith('u_')) throw new Error('ID de descarga directa inválido');
  const payload = modId.slice(2);
  if (!payload || !/^[A-Za-z0-9_-]+$/.test(payload)) {
    throw new Error('ID de descarga directa inválido');
  }
  let url = '';
  try {
    url = Buffer.from(payload, 'base64url').toString('utf8');
  } catch {
    throw new Error('ID de descarga directa inválido');
  }
  return validateDirectDownloadUrl(url);
}

function describeDirectUrl(url: string): { name: string; fileName: string; host: string } {
  const parsed = new URL(url);
  const host = stripHostBrackets(parsed.hostname).replace(/^www\./, '') || 'descarga directa';
  const segment = parsed.pathname.split('/').filter(Boolean).pop() || '';
  let decoded = '';
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    decoded = segment;
  }
  let fileName = cleanFileName(decoded || 'mod-directo');
  if (fileName.length > 120) {
    const ext = path.extname(fileName);
    const safeExt = ext.length <= 16 ? ext : '';
    const stem = path.basename(fileName, ext).slice(0, Math.max(1, 120 - safeExt.length));
    fileName = `${stem || 'mod'}${safeExt}`;
  }
  const base = fileName
    .replace(/\.[A-Za-z0-9]{1,10}$/, '')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { name: (base || host || 'Mod directo').slice(0, 120), fileName, host };
}

function validateDownloadUrl(rawUrl: string, source: ModSource = 'gamebanana'): string {
  if (source === 'direct') return validateDirectDownloadUrl(rawUrl);
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL de descarga inválida');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('La descarga del mod debe usar HTTPS');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'gamebanana.com' && !host.endsWith('.gamebanana.com')) {
    throw new Error(`Dominio de descarga no permitido: ${host}`);
  }
  return parsed.toString();
}

function detectArchiveKind(filePath: string, fileName: string): ArchiveKind {
  let head = Buffer.alloc(0);
  try {
    const fd = fs.openSync(filePath, 'r');
    head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
  } catch {
    // ignore and fall back to extension
  }
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03) return 'zip';
  if (head.length >= 4 && head.toString('ascii', 0, 4) === 'Rar!') return 'rar';
  if (
    head.length >= 6 &&
    head[0] === 0x37 &&
    head[1] === 0x7a &&
    head[2] === 0xbc &&
    head[3] === 0xaf &&
    head[4] === 0x27 &&
    head[5] === 0x1c
  ) {
    return '7z';
  }
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.zip' || ext === '.dusk' && head.length >= 4 && head[0] === 0x50) return 'zip';
  if (ext === '.rar') return 'rar';
  if (ext === '.7z') return '7z';
  return 'single';
}

function execFileAsync(
  exe: string,
  args: string[],
  timeout = 180000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      exe,
      args,
      { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || err.message || '').trim();
          reject(new Error(detail || err.message));
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

function walkFiles(root: string, current = root, out: string[] = []): string[] {
  for (const dirent of fs.readdirSync(current, { withFileTypes: true })) {
    const full = path.join(current, dirent.name);
    if (dirent.isSymbolicLink()) {
      throw new Error(`El archivo contiene un enlace simbólico no permitido: ${dirent.name}`);
    }
    if (dirent.isDirectory()) {
      walkFiles(root, full, out);
    } else if (dirent.isFile()) {
      out.push(full);
    }
  }
  return out;
}

export class LocalModsAdapter implements ModsPort {
  private readonly manifestPath: string;
  private readonly cacheRoot: string;
  private readonly backupsRoot: string;
  private manifest: ModManifest | null = null;
  private readonly resolvedGames = new Map<
    string,
    { value: ResolvedGameBananaGame | null; at: number }
  >();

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
    const page = Math.max(1, Math.min(50, Math.floor(params.page ?? 1)));
    const perPage = Math.max(1, Math.min(30, Math.floor(params.perPage ?? 24)));
    const gameName = String(params.gameName || '').trim();
    const query = String(params.query || '').trim();
    const candidateNames = Array.from(
      new Set(
        [...(Array.isArray(params.aliases) ? params.aliases : []), params.gameName]
          .map((n) => String(n || '').trim())
          .filter(Boolean)
      )
    );
    let resolved: ResolvedGameBananaGame | null = null;
    for (const candidateName of candidateNames) {
      resolved = await this.resolveGameBananaGame(candidateName);
      if (resolved) break;
    }

    if (!resolved) {
      return {
        results: [],
        globalSearch: false,
        gameUnmatched: true,
      };
    }

    let records: unknown[] = [];
    let fromSubfeed = false;
    if (query) {
      const qs = new URLSearchParams({
        _sSearchString: query,
        _sModelName: 'Mod',
        _nPerpage: String(perPage),
        _nPage: String(page),
        _idGameRow: resolved.id,
      });
      const data = await this.fetchJson(`${GAME_BANANA_API}/Util/Search/Results?${qs.toString()}`);
      records = Array.isArray((data as { _aRecords?: unknown[] })._aRecords)
        ? (data as { _aRecords: unknown[] })._aRecords
        : [];
    } else {
      fromSubfeed = true;
      const data = await this.fetchJson(
        `${GAME_BANANA_API}/Game/${resolved.id}/Subfeed?_nPage=${page}&_sSort=default`
      );
      records = Array.isArray((data as { _aRecords?: unknown[] })._aRecords)
        ? (data as { _aRecords: unknown[] })._aRecords
        : [];
    }

    const seen = new Set<string>();
    const results: ModSearchResult[] = [];
    for (const raw of records) {
      const rec = raw as Record<string, unknown>;
      if (!rec || rec._bHasFiles === false) continue;
      const recordGameId = gameIdOf(rec);
      if (recordGameId) {
        // Verificación estricta: el mod debe pertenecer exactamente a la ficha resuelta.
        if (recordGameId !== resolved.id) continue;
      } else if (!fromSubfeed) {
        // En búsquedas por texto GameBanana siempre incluye _aGame; si falta, no lo aceptamos.
        continue;
      }
      const mapped = mapGameBananaResult(raw, resolved.name);
      if (!mapped || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      results.push(mapped);
      if (results.length >= perPage) break;
    }

    return {
      results,
      resolvedGameId: resolved.id,
      resolvedGameName: resolved.name,
      globalSearch: false,
      gameUnmatched: false,
    };
  }

  private async resolveGameBananaGame(
    gameName: string
  ): Promise<ResolvedGameBananaGame | null> {
    const key = normalizeName(gameName);
    if (!key) return null;
    const cached = this.resolvedGames.get(key);
    if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) return cached.value;

    let best: { id: string; name: string; score: number; subs: number } | null = null;
    try {
      const qs = new URLSearchParams({
        _sSearchString: gameName,
        _sModelName: 'Game',
        _nPerpage: '10',
      });
      const data = await this.fetchJson(`${GAME_BANANA_API}/Util/Search/Results?${qs.toString()}`);
      const records = Array.isArray((data as { _aRecords?: unknown[] })._aRecords)
        ? ((data as { _aRecords: unknown[] })._aRecords as Record<string, unknown>[])
        : [];
      for (const rec of records) {
        const id = rec._idRow != null ? String(rec._idRow) : '';
        const name = typeof rec._sName === 'string' ? rec._sName.trim() : '';
        if (!/^\d+$/.test(id) || !name) continue;
        const score = scoreGameName(gameName, name);
        const subs = numOrUndefined(rec._nSubscriberCount) ?? 0;
        if (score < 92) continue;
        if (!best || score > best.score || (score === best.score && subs > best.subs)) {
          best = { id, name, score, subs };
        }
      }
    } catch {
      best = null;
    }
    const value = best ? { id: best.id, name: best.name } : null;
    this.resolvedGames.set(key, { value, at: Date.now() });
    return value;
  }

  private async fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`GameBanana respondió HTTP ${res.status}`);
    }
    return res.json();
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
    if (!/^\d+$/.test(modId)) {
      throw new Error('ID de mod de GameBanana inválido');
    }
    const data = (await this.fetchJson(`${GAME_BANANA_API}/Mod/${modId}/ProfilePage`)) as Record<
      string,
      unknown
    >;
    if (!data || data._idRow == null) {
      throw new Error('No se encontró el mod en GameBanana');
    }
    const files = Array.isArray(data._aFiles)
      ? (data._aFiles as Array<Record<string, unknown>>).filter(
          (f) => f && typeof f._sDownloadUrl === 'string' && f._sDownloadUrl && f._bIsArchived !== true
        )
      : [];
    files.sort(
      (a, b) => Number(b._tsDateAdded || 0) - Number(a._tsDateAdded || 0)
    );
    let downloadUrl = '';
    let fileName = `mod-${modId}.zip`;
    if (files.length > 0) {
      downloadUrl = validateDownloadUrl(String(files[0]._sDownloadUrl));
      fileName = cleanFileName(String(files[0]._sFile || fileName));
    } else if (typeof data._sDownloadUrl === 'string' && data._sDownloadUrl) {
      downloadUrl = validateDownloadUrl(data._sDownloadUrl);
    }
    if (!downloadUrl) {
      throw new Error('Este mod no tiene archivos descargables');
    }
    const submitter = data._aSubmitter as Record<string, unknown> | undefined;
    return {
      source: 'gamebanana',
      modId,
      name: typeof data._sName === 'string' && data._sName.trim() ? data._sName.trim() : `Mod ${modId}`,
      author:
        submitter && typeof submitter._sName === 'string' && submitter._sName.trim()
          ? submitter._sName.trim()
          : undefined,
      version:
        typeof data._sVersion === 'string' && data._sVersion.trim()
          ? data._sVersion.trim()
          : undefined,
      fileName,
      downloadUrl,
      pageUrl:
        typeof data._sProfileUrl === 'string' && data._sProfileUrl.startsWith('https://gamebanana.com/')
          ? data._sProfileUrl
          : `https://gamebanana.com/mods/${modId}`,
    };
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
      await this.removeInstalled(game.gameKey, installedId);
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
      await this.downloadToFile(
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
      const targetDir = await this.extractIntoGame(
        tempArchive,
        tempExtractDir,
        game,
        gameDir,
        modsDir,
        options,
        download.fileName
      );
      return await this.commitInstalled(game, download, targetDir);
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

  private async downloadToFile(
    rawUrl: string,
    destPath: string,
    onBytes: (percent: number | undefined, bytes: number) => void,
    source: ModSource = 'gamebanana'
  ): Promise<void> {
    let url = validateDownloadUrl(rawUrl, source);
    let res: Response | null = null;
    for (let redirects = 0; redirects < 5; redirects++) {
      res = await fetch(url, {
        redirect: 'manual',
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(30000),
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) throw new Error('Redirección de descarga inválida');
        url = validateDownloadUrl(new URL(location, url).toString(), source);
        continue;
      }
      break;
    }
    if (!res || !res.ok) {
      throw new Error(`No se pudo descargar el mod (HTTP ${res?.status ?? 'sin respuesta'})`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      source === 'direct' &&
      (contentType.startsWith('text/html') || contentType.startsWith('application/xhtml'))
    ) {
      throw new Error('La URL apunta a una página web, no a un archivo descargable');
    }
    const total = Number(res.headers.get('content-length') || 0);
    if (total > MAX_DOWNLOAD_BYTES) {
      throw new Error('El archivo del mod es demasiado grande');
    }
    if (!res.body) throw new Error('Respuesta de descarga vacía');

    const fd = fs.openSync(destPath, 'w');
    let received = 0;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        const buf = Buffer.from(chunk);
        received += buf.length;
        if (received > MAX_DOWNLOAD_BYTES) {
          throw new Error('El archivo del mod excede el límite de tamaño permitido');
        }
        fs.writeSync(fd, buf);
        onBytes(total > 0 ? Math.min(100, (received / total) * 100) : undefined, received);
      }
    } finally {
      fs.closeSync(fd);
    }
    if (received === 0) throw new Error('La descarga del mod está vacía');
  }

  private async getExternalExtractor(kind: 'rar' | '7z'): Promise<ExternalExtractor | null> {
    const env7z = process.env.ARTAG_7Z_PATH;
    const envRar = process.env.ARTAG_WINRAR_PATH;
    const candidates: Array<{ exe: string; kind: ExternalExtractor['kind'] }> = [];
    if (kind === '7z') {
      if (env7z) candidates.push({ exe: env7z, kind: '7z' });
      candidates.push(
        { exe: 'C:\\Program Files\\7-Zip\\7z.exe', kind: '7z' },
        { exe: 'C:\\Program Files (x86)\\7-Zip\\7z.exe', kind: '7z' },
        { exe: 'C:\\Program Files\\WinRAR\\WinRAR.exe', kind: 'winrar' }
      );
      for (const dir of (process.env.PATH || '').split(path.delimiter)) {
        if (!dir) continue;
        candidates.push({ exe: path.join(dir, '7z.exe'), kind: '7z' });
        candidates.push({ exe: path.join(dir, '7za.exe'), kind: '7z' });
      }
    } else {
      if (envRar) candidates.push({ exe: envRar, kind: 'winrar' });
      candidates.push(
        { exe: 'C:\\Program Files\\WinRAR\\WinRAR.exe', kind: 'winrar' },
        { exe: 'C:\\Program Files\\WinRAR\\UnRAR.exe', kind: 'unrar' },
        { exe: 'C:\\Program Files (x86)\\WinRAR\\WinRAR.exe', kind: 'winrar' },
        { exe: 'C:\\Program Files (x86)\\WinRAR\\UnRAR.exe', kind: 'unrar' },
        { exe: 'C:\\Program Files\\7-Zip\\7z.exe', kind: '7z' },
        { exe: 'C:\\Program Files (x86)\\7-Zip\\7z.exe', kind: '7z' }
      );
      for (const dir of (process.env.PATH || '').split(path.delimiter)) {
        if (!dir) continue;
        candidates.push({ exe: path.join(dir, '7z.exe'), kind: '7z' });
        candidates.push({ exe: path.join(dir, 'UnRAR.exe'), kind: 'unrar' });
        candidates.push({ exe: path.join(dir, 'WinRAR.exe'), kind: 'winrar' });
      }
    }
    for (const candidate of candidates) {
      if (!candidate.exe) continue;
      try {
        if (fs.existsSync(candidate.exe) && fs.statSync(candidate.exe).isFile()) {
          return { exe: candidate.exe, kind: candidate.kind };
        }
      } catch {
        // continue
      }
    }
    return null;
  }

  private async listExternalArchive(
    archivePath: string,
    extractor: ExternalExtractor
  ): Promise<{ entries: ArchivePlanEntry[] }> {
    if (extractor.kind === '7z') {
      const { stdout } = await execFileAsync(extractor.exe, ['l', '-slt', archivePath]);
      const sepIdx = stdout.indexOf('----------');
      const listing = sepIdx >= 0 ? stdout.slice(sepIdx + 10) : stdout;
      const blocks = listing.split(/\r?\n\r?\n/);
      const entries: ArchivePlanEntry[] = [];
      let total = 0;
      for (const block of blocks) {
        const fields: Record<string, string> = {};
        for (const line of block.split(/\r?\n/)) {
          const m = line.match(/^([A-Za-z0-9 _-]+?)\s*=\s*(.*)$/);
          if (m) fields[m[1].trim().toLowerCase()] = m[2].trim();
        }
        if (!fields.path) continue;
        if (fields['symbolic link']) {
          throw new Error('El archivo contiene un enlace simbólico no permitido');
        }
        if (fields.folder === '+') continue;
        const rel = normalizeArchivePath(fields.path);
        if (!rel) throw new Error(`Ruta insegura dentro del archivo: ${fields.path}`);
        const size = Number(fields.size || 0) || 0;
        total += size;
        if (total > MAX_EXTRACT_BYTES) throw new Error('El contenido del mod es demasiado grande');
        entries.push({ rel, size });
        if (entries.length > MAX_ARCHIVE_FILES) throw new Error('El mod contiene demasiados archivos');
      }
      if (entries.length === 0) throw new Error('El archivo comprimido está vacío');
      return { entries };
    }
    const args = extractor.kind === 'unrar' ? ['lb', '-p-', archivePath] : ['lb', archivePath];
    const { stdout } = await execFileAsync(extractor.exe, args);
    const entries: ArchivePlanEntry[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const raw = line.trim();
      if (!raw) continue;
      const rel = normalizeArchivePath(raw);
      if (!rel) throw new Error(`Ruta insegura dentro del archivo: ${raw}`);
      entries.push({ rel, size: 0 });
      if (entries.length > MAX_ARCHIVE_FILES) throw new Error('El mod contiene demasiados archivos');
    }
    if (entries.length === 0) throw new Error('El archivo comprimido está vacío');
    return { entries };
  }

  private resolveTargetDir(
    game: ModGameContext,
    gameDir: string,
    modsDir: string,
    options: ModInstallOptions,
    kind: ArchiveKind,
    entries: string[]
  ): { targetDir: string; targetIsModsDir: boolean } {
    if (options.targetMode === 'mods') {
      return { targetDir: modsDir, targetIsModsDir: true };
    }
    if (options.targetMode === 'root') {
      return { targetDir: gameDir, targetIsModsDir: false };
    }
    if (options.targetMode === 'custom') {
      const sub = validateCustomSubdir(options.customSubdir);
      const targetDir = path.resolve(gameDir, sub.split('\\').join(path.sep));
      if (!isPathInside(gameDir, targetDir)) {
        throw new Error('La subcarpeta de instalación queda fuera de la carpeta del juego');
      }
      const resolvedMods = path.resolve(modsDir);
      const isMods =
        process.platform === 'win32'
          ? targetDir.toLowerCase() === resolvedMods.toLowerCase()
          : targetDir === resolvedMods;
      return { targetDir, targetIsModsDir: isMods };
    }

    // Automático
    if (game.platform === 'recomp' || kind === 'single' || entries.length === 0) {
      return { targetDir: modsDir, targetIsModsDir: true };
    }
    const topLevel = new Set(
      entries
        .map((e) => e.split('/')[0].toLowerCase())
        .filter((s) => Boolean(s))
    );
    const rootMarkers = ['mods', 'bepinex', 'plugins', 'userdata', 'content', 'data'];
    if (rootMarkers.some((marker) => topLevel.has(marker))) {
      return { targetDir: gameDir, targetIsModsDir: false };
    }
    return { targetDir: modsDir, targetIsModsDir: true };
  }

  private async extractIntoGame(
    archivePath: string,
    tempExtractDir: string,
    game: ModGameContext,
    gameDir: string,
    modsDir: string,
    options: ModInstallOptions,
    fileName: string
  ): Promise<string> {
    const kind = detectArchiveKind(archivePath, fileName);

    if (kind === 'zip') {
      const zip = new AdmZip(archivePath);
      const zipEntries = zip.getEntries();
      const plan: Array<{ entry: AdmZip.IZipEntry; rel: string; size: number }> = [];
      let total = 0;
      for (const entry of zipEntries) {
        if (entry.isDirectory) continue;
        const rel = normalizeArchivePath(entry.entryName);
        if (!rel) {
          if (entry.entryName.trim() === '' || entry.entryName.trim() === '/') continue;
          throw new Error(`Ruta insegura dentro del ZIP: ${entry.entryName}`);
        }
        const unixMode = (entry.header.attr >>> 16) & 0o170000;
        if (unixMode === 0o120000) {
          throw new Error(`El ZIP contiene un enlace simbólico no permitido: ${entry.entryName}`);
        }
        const size = Number(entry.header.size || 0);
        total += size;
        if (total > MAX_EXTRACT_BYTES) {
          throw new Error('El contenido del mod es demasiado grande');
        }
        if (zipEntries.length > MAX_ARCHIVE_FILES) {
          throw new Error('El mod contiene demasiados archivos');
        }
        plan.push({ entry, rel, size });
      }
      if (plan.length === 0) throw new Error('El archivo ZIP está vacío');
      const { targetDir, targetIsModsDir } = this.resolveTargetDir(
        game,
        gameDir,
        modsDir,
        options,
        'zip',
        plan.map((p) => p.rel)
      );
      const entries: ExtractEntry[] = plan.map((p) => ({
        rel: targetIsModsDir ? stripModsPrefix(p.rel) : p.rel,
        data: p.entry.getData(),
      }));
      this.applyExtractEntries(game, targetDir, entries);
      return targetDir;
    }

    if (kind === 'single') {
      const name = cleanFileName(fileName);
      const rel = normalizeArchivePath(name);
      if (!rel) throw new Error('Nombre de archivo inválido');
      const { targetDir } = this.resolveTargetDir(
        game,
        gameDir,
        modsDir,
        options,
        'single',
        [rel]
      );
      const data = fs.readFileSync(archivePath);
      this.applyExtractEntries(game, targetDir, [{ rel, data }]);
      return targetDir;
    }

    // RAR / 7z: extraer con 7-Zip o WinRAR a una carpeta temporal y luego aplicar
    const extractor = await this.getExternalExtractor(kind);
    if (!extractor) {
      throw new Error(
        `No se encontró 7-Zip ni WinRAR para extraer archivos ${kind.toUpperCase()}. Instala 7-Zip o WinRAR en el PC.`
      );
    }
    const { entries: plan } = await this.listExternalArchive(archivePath, extractor);
    const { targetDir, targetIsModsDir } = this.resolveTargetDir(
      game,
      gameDir,
      modsDir,
      options,
      kind,
      plan.map((p) => p.rel)
    );

    fs.mkdirSync(tempExtractDir, { recursive: true });
    if (extractor.kind === '7z') {
      await execFileAsync(extractor.exe, ['x', '-y', `-o${tempExtractDir}`, archivePath]);
    } else if (extractor.kind === 'unrar') {
      await execFileAsync(extractor.exe, ['x', '-o+', '-y', '-p-', archivePath, `${tempExtractDir}${path.sep}`]);
    } else {
      await execFileAsync(extractor.exe, [
        'x',
        '-ibck',
        '-o+',
        '-y',
        archivePath,
        `${tempExtractDir}${path.sep}`,
      ]);
    }
    const files = walkFiles(tempExtractDir);
    const entries: ExtractEntry[] = [];
    for (const file of files) {
      const relRaw = path.relative(tempExtractDir, file).split(path.sep).join('/');
      const rel = normalizeArchivePath(relRaw);
      if (!rel) throw new Error(`Ruta extraída insegura: ${relRaw}`);
      entries.push({
        rel: targetIsModsDir ? stripModsPrefix(rel) : rel,
        sourcePath: file,
      });
    }
    if (entries.length === 0) throw new Error('El archivo comprimido no contiene archivos');
    this.applyExtractEntries(game, targetDir, entries);
    return targetDir;
  }

  private applyExtractEntries(
    game: ModGameContext,
    targetDir: string,
    entries: ExtractEntry[]
  ): void {
    if (!isPathInside(game.gameDir, targetDir)) {
      throw new Error('La carpeta de destino de los mods no es válida');
    }
    fs.mkdirSync(targetDir, { recursive: true });
    const installedIdForBackup = `${game.gameKey}`;
    const written: string[] = [];
    const backups: Array<{ file: string; backup: string; absFile: string }> = [];
    const backedUp = new Set<string>();
    const sanitizeSegment = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);

    try {
      let index = 0;
      for (const entry of entries) {
        const rel = normalizeArchivePath(entry.rel);
        if (!rel) throw new Error(`Ruta de archivo inválida en el mod: ${entry.rel}`);
        const dest = resolveInside(targetDir, rel);
        if (fs.existsSync(dest) && fs.statSync(dest).isDirectory()) {
          throw new Error(`El mod intenta reemplazar una carpeta con un archivo: ${rel}`);
        }
        if (fs.existsSync(dest) && !backedUp.has(dest)) {
          const backupDir = path.join(
            this.backupsRoot,
            sanitizeSegment(installedIdForBackup),
            `${Date.now()}_${process.pid}`
          );
          fs.mkdirSync(backupDir, { recursive: true });
          const backupPath = path.join(backupDir, `backup_${index++}`);
          fs.copyFileSync(dest, backupPath);
          backups.push({ file: rel, backup: backupPath, absFile: dest });
          backedUp.add(dest);
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (entry.data) {
          fs.writeFileSync(dest, entry.data);
        } else if (entry.sourcePath) {
          fs.copyFileSync(entry.sourcePath, dest);
        }
        written.push(rel);
      }
    } catch (err) {
      // Rollback: borrar lo escrito y restaurar backups
      for (const rel of written) {
        try {
          const p = resolveInside(targetDir, rel);
          if (fs.existsSync(p) && fs.statSync(p).isFile()) fs.unlinkSync(p);
        } catch {
          // ignore rollback errors
        }
      }
      for (const b of backups) {
        try {
          if (fs.existsSync(b.backup)) {
            fs.mkdirSync(path.dirname(b.absFile), { recursive: true });
            fs.copyFileSync(b.backup, b.absFile);
            fs.unlinkSync(b.backup);
          }
        } catch {
          // ignore rollback errors
        }
      }
      throw err;
    }

    this.pendingExtraction = {
      targetDir,
      files: written,
      backups: backups.map((b) => ({ file: b.file, backup: b.backup })),
    };
  }

  private pendingExtraction: {
    targetDir: string;
    files: string[];
    backups: StoredBackup[];
  } | null = null;

  private async commitInstalled(
    game: ModGameContext,
    download: ModDownloadInfo,
    targetDir: string
  ): Promise<InstalledMod> {
    const extraction = this.pendingExtraction;
    this.pendingExtraction = null;
    if (!extraction) throw new Error('No hay archivos extraídos para registrar');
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
      targetDir: extraction.targetDir || targetDir,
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

    const targetDir = path.resolve(record.targetDir);
    const backupFiles = new Set(record.backups.map((b) => b.file));
    for (const rel of record.files) {
      if (backupFiles.has(rel)) continue;
      try {
        const p = resolveInside(targetDir, rel);
        if (fs.existsSync(p) && fs.statSync(p).isFile()) fs.unlinkSync(p);
      } catch {
        // ignore missing/unsafe files during uninstall
      }
    }
    for (const b of record.backups) {
      try {
        const original = resolveInside(targetDir, b.file);
        if (fs.existsSync(b.backup)) {
          fs.mkdirSync(path.dirname(original), { recursive: true });
          fs.copyFileSync(b.backup, original);
          fs.unlinkSync(b.backup);
        }
      } catch {
        // ignore restore errors
      }
    }
    // limpiar carpetas vacías creadas por el mod
    const dirs = new Set<string>();
    for (const rel of record.files) {
      let dir = path.dirname(resolveInside(targetDir, rel));
      while (dir && isPathInside(targetDir, dir) && dir !== targetDir) {
        dirs.add(dir);
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    }
    const sortedDirs = Array.from(dirs).sort((a, b) => b.length - a.length);
    for (const dir of sortedDirs) {
      try {
        if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
      } catch {
        // ignore
      }
    }
    manifest.installed[gameKey] = list.filter((m) => m.id !== installedId);
    if (manifest.installed[gameKey].length === 0) {
      delete manifest.installed[gameKey];
    }
    this.saveManifest();
    return true;
  }
}
