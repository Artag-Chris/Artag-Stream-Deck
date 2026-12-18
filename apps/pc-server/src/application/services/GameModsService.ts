import type { InstalledMod, ModSource } from '@artag/contracts';
import type {
  ModDownloadInfo,
  ModGameContext,
  ModInstallOptions,
  ModInstallProgress,
  ModsPort,
  ModSearchOutcome,
  ModTargetMode,
} from '../../domain/ports/out/ModsPort.js';

const VALID_SOURCES: ModSource[] = ['gamebanana', 'direct'];
const VALID_TARGET_MODES: ModTargetMode[] = ['auto', 'mods', 'root', 'custom'];
const MAX_MOD_ID_LENGTH = 64;
export const MAX_DIRECT_URL_LENGTH = 4096;
const MAX_DIRECT_MOD_ID_LENGTH = 6000;
const MAX_QUERY_LENGTH = 80;
const MAX_CUSTOM_SUBDIR_LENGTH = 180;
const RESERVED_WINDOWS_NAMES =
  /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function isModSource(value: unknown): value is ModSource {
  return typeof value === 'string' && (VALID_SOURCES as string[]).includes(value);
}

export function normalizeModSource(value: unknown): ModSource | null {
  if (isModSource(value)) return value;
  return null;
}

export function normalizeModId(
  value: unknown,
  source: ModSource = 'gamebanana'
): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim();
  const maxLength = source === 'direct' ? MAX_DIRECT_MOD_ID_LENGTH : MAX_MOD_ID_LENGTH;
  if (!clean || clean.length > maxLength) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(clean)) return null;
  return clean;
}

export function sanitizeSearchQuery(value: unknown, maxLength = MAX_QUERY_LENGTH): string {
  if (typeof value !== 'string') return '';
  const limit = Number.isFinite(maxLength)
    ? Math.max(1, Math.min(MAX_DIRECT_URL_LENGTH, Math.floor(maxLength)))
    : MAX_QUERY_LENGTH;
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}

/**
 * Valida una subcarpeta relativa para instalar mods dentro de la carpeta del juego.
 * Rechaza rutas absolutas, unidades de disco, `..`, caracteres inválidos de Windows
 * y nombres reservados. Devuelve la subcarpeta normalizada con separador `\`.
 */
export function validateCustomSubdir(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Falta la subcarpeta personalizada');
  }
  const clean = raw.trim().replace(/\//g, '\\').replace(/\\+/g, '\\').replace(/^\\+|\\+$/g, '');
  if (!clean) {
    throw new Error('Falta la subcarpeta personalizada');
  }
  if (clean.length > MAX_CUSTOM_SUBDIR_LENGTH) {
    throw new Error('La subcarpeta personalizada es demasiado larga');
  }
  if (/^[A-Za-z]:/.test(clean) || clean.startsWith('\\')) {
    throw new Error('La subcarpeta debe ser relativa a la carpeta del juego');
  }
  if (/[<>:"|?*\u0000-\u001f]/.test(clean)) {
    throw new Error('La subcarpeta contiene caracteres no permitidos');
  }
  const segments = clean.split('\\');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new Error('La subcarpeta no puede contener ".." ni segmentos vacíos');
    }
    if (/[. ]$/.test(segment)) {
      throw new Error('Los segmentos de la subcarpeta no pueden terminar en punto o espacio');
    }
    if (RESERVED_WINDOWS_NAMES.test(segment)) {
      throw new Error(`Nombre de carpeta reservado en Windows: ${segment}`);
    }
  }
  return segments.join('\\');
}

export function joinWindowsPath(base: string, ...parts: string[]): string {
  let out = String(base || '').replace(/[\\/]+$/, '');
  for (const part of parts) {
    const clean = String(part || '').replace(/^[\\/]+|[\\/]+$/g, '');
    if (clean) out = out ? `${out}\\${clean}` : clean;
  }
  return out;
}

export function normalizeInstallOptions(raw: {
  targetMode?: unknown;
  customSubdir?: unknown;
}): ModInstallOptions {
  const modeRaw = raw.targetMode;
  const targetMode: ModTargetMode = (VALID_TARGET_MODES as string[]).includes(String(modeRaw))
    ? (modeRaw as ModTargetMode)
    : 'auto';

  if (targetMode === 'custom') {
    return { targetMode, customSubdir: validateCustomSubdir(raw.customSubdir) };
  }
  return { targetMode };
}

export function normalizeModSelection(
  raw: unknown
): Array<{ source: ModSource; modId: string }> {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const selected: Array<{ source: ModSource; modId: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const source = normalizeModSource(record.source);
    const modId = normalizeModId(record.modId, source ?? 'gamebanana');
    if (!source || !modId) continue;
    const key = `${source}:${modId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    selected.push({ source, modId });
    if (selected.length >= 25) break;
  }
  return selected;
}

export class GameModsService {
  constructor(private readonly modsPort: ModsPort) {}

  async search(
    game: ModGameContext,
    source: ModSource,
    query: string
  ): Promise<ModSearchOutcome> {
    if (!isModSource(source)) {
      throw new Error(`Fuente de mods no soportada: ${String(source)}`);
    }
    return this.modsPort.search(source, {
      gameName: game.gameName,
      aliases: game.searchAliases,
      query: sanitizeSearchQuery(query, source === 'direct' ? MAX_DIRECT_URL_LENGTH : MAX_QUERY_LENGTH),
    });
  }

  async resolveDownload(source: ModSource, modId: string): Promise<ModDownloadInfo> {
    if (!isModSource(source)) throw new Error(`Fuente de mods no soportada: ${String(source)}`);
    const cleanId = normalizeModId(modId, source);
    if (!cleanId) throw new Error('ID de mod inválido');
    const info = await this.modsPort.resolveDownload(source, cleanId);
    if (!info.downloadUrl) {
      throw new Error('El mod no tiene un archivo descargable');
    }
    return info;
  }

  async install(
    game: ModGameContext,
    source: ModSource,
    modId: string,
    options: ModInstallOptions,
    onProgress?: (progress: ModInstallProgress) => void
  ): Promise<InstalledMod> {
    if (!isModSource(source)) throw new Error(`Fuente de mods no soportada: ${source}`);
    const cleanId = normalizeModId(modId, source);
    if (!cleanId) throw new Error('ID de mod inválido');
    const safeOptions: ModInstallOptions =
      options.targetMode === 'custom'
        ? { targetMode: 'custom', customSubdir: validateCustomSubdir(options.customSubdir) }
        : { targetMode: options.targetMode };
    const download = await this.resolveDownload(source, cleanId);
    return this.modsPort.installMod(game, download, safeOptions, onProgress);
  }

  async listInstalled(gameKey: string): Promise<InstalledMod[]> {
    return this.modsPort.listInstalled(gameKey);
  }

  async uninstall(gameKey: string, installedId: string): Promise<boolean> {
    if (!installedId || typeof installedId !== 'string') {
      throw new Error('ID de mod instalado inválido');
    }
    return this.modsPort.uninstallMod(gameKey, installedId.trim());
  }
}
