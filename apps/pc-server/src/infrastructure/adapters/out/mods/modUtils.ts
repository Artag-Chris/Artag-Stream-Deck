import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import type { InstalledMod, ModSearchResult, ModSource } from '@artag/contracts';
import { MAX_DIRECT_URL_LENGTH } from '../../../../application/services/GameModsService.js';

export const GAME_BANANA_API = 'https://gamebanana.com/apiv11';
export const USER_AGENT = 'ArtagStreamDeck/2.2.0 (Windows; mod browser)';
export const MAX_DOWNLOAD_BYTES = 1_500_000_000;
export const MAX_EXTRACT_BYTES = 1_500_000_000;
export const MAX_ARCHIVE_FILES = 20_000;
export const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;

export interface StoredBackup {
  file: string;
  backup: string;
}

export interface StoredInstalledMod extends InstalledMod {
  files: string[];
  backups: StoredBackup[];
}

export interface ModManifest {
  version: 1;
  installed: Record<string, StoredInstalledMod[]>;
}

export interface ResolvedGameBananaGame {
  id: string;
  name: string;
}

export type ArchiveKind = 'zip' | 'rar' | '7z' | 'single';

export interface ExtractEntry {
  rel: string;
  data?: Buffer;
  sourcePath?: string;
}

export interface ArchivePlanEntry {
  rel: string;
  size: number;
}

export interface ExternalExtractor {
  exe: string;
  kind: '7z' | 'winrar' | 'unrar';
}

export interface LocalModsAdapterOptions {
  manifestPath?: string;
  cacheRoot?: string;
  backupsRoot?: string;
}

export function cleanFileName(name: string): string {
  const base = path.basename(String(name || 'mod.zip').replace(/[\\/]+/g, '/'));
  const cleaned = base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim();
  return cleaned || 'mod.zip';
}

export function normalizeArchivePath(raw: string): string | null {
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

export function stripModsPrefix(rel: string): string {
  const parts = rel.split('/');
  if (parts.length > 1 && parts[0].toLowerCase() === 'mods') {
    return parts.slice(1).join('/');
  }
  return rel;
}

export function resolveInside(root: string, relative: string): string {
  const base = path.resolve(root);
  const target = path.resolve(base, relative.split('/').join(path.sep));
  const baseCmp = process.platform === 'win32' ? base.toLowerCase() : base;
  const targetCmp = process.platform === 'win32' ? target.toLowerCase() : target;
  if (targetCmp !== baseCmp && !targetCmp.startsWith(baseCmp + path.sep)) {
    throw new Error(`Ruta fuera de la carpeta permitida: ${relative}`);
  }
  return target;
}

export function isPathInside(root: string, candidate: string): boolean {
  const base = path.resolve(root);
  const target = path.resolve(candidate);
  const baseCmp = process.platform === 'win32' ? base.toLowerCase() : base;
  const targetCmp = process.platform === 'win32' ? target.toLowerCase() : target;
  return targetCmp === baseCmp || targetCmp.startsWith(baseCmp + path.sep);
}

export function stripHtml(value: string): string {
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

export function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function coreGameName(value: string): string {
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

export const PORT_DESCRIPTOR_TOKENS = new Set([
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

export function extractParenthetical(value: string): string | null {
  const match = value.trim().match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  return match ? match[2] : null;
}

/**
 * Acepta una ficha de GameBanana cuyo paréntesis describe el mismo título base
 * seguido solo de plataforma/port (p. ej. "Dusklight (The Legend of Zelda:
 * Twilight Princess PC Port)"), pero rechaza secuelas/remakes como
 * "Final Fantasy VII Remake" al buscar "Final Fantasy VII".
 */
export function parentheticalMatchesTitle(input: string, candidate: string): boolean {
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

export function hasParentheticalPortSuffix(alias: string, candidate: string): boolean {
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
export function scoreGameName(input: string, candidate: string): number {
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

export function mapGameBananaImage(media: unknown): string {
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

export function numOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function gameIdOf(record: Record<string, unknown>): string {
  const game = record._aGame;
  if (!game || typeof game !== 'object') return '';
  const id = (game as Record<string, unknown>)._idRow;
  return id != null && /^\d+$/.test(String(id)) ? String(id) : '';
}

export function mapGameBananaResult(raw: unknown, fallbackGameName?: string): ModSearchResult | null {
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

export function stripHostBrackets(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '');
}

export function isBlockedDirectHost(hostname: string): boolean {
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

export function validateDirectDownloadUrl(rawUrl: string): string {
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

export function encodeDirectId(url: string): string {
  return `u_${Buffer.from(url, 'utf8').toString('base64url')}`;
}

export function decodeDirectId(modId: string): string {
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

export function describeDirectUrl(url: string): { name: string; fileName: string; host: string } {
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

export function validateDownloadUrl(rawUrl: string, source: ModSource = 'gamebanana'): string {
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

export function detectArchiveKind(filePath: string, fileName: string): ArchiveKind {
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

export function execFileAsync(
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

export function walkFiles(root: string, current = root, out: string[] = []): string[] {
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

