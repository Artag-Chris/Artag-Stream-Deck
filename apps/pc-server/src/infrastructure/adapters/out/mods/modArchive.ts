import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import type { ModGameContext, ModInstallOptions } from '../../../../domain/ports/out/ModsPort.js';
import { validateCustomSubdir } from '../../../../application/services/GameModsService.js';
import {
  MAX_ARCHIVE_FILES,
  MAX_EXTRACT_BYTES,
  cleanFileName,
  detectArchiveKind,
  execFileAsync,
  isPathInside,
  normalizeArchivePath,
  resolveInside,
  stripModsPrefix,
  walkFiles,
  type ArchiveKind,
  type ArchivePlanEntry,
  type ExternalExtractor,
  type ExtractEntry,
  type StoredBackup,
  type StoredInstalledMod,
} from './modUtils.js';

export interface ExtractionResult {
  targetDir: string;
  files: string[];
  backups: StoredBackup[];
}

async function getExternalExtractor(kind: 'rar' | '7z'): Promise<ExternalExtractor | null> {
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
      // continue searching candidates
    }
  }
  return null;
}

async function listExternalArchive(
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

function resolveTargetDir(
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

  if (game.platform === 'recomp' || kind === 'single' || entries.length === 0) {
    return { targetDir: modsDir, targetIsModsDir: true };
  }
  const topLevel = new Set(
    entries.map((e) => e.split('/')[0].toLowerCase()).filter(Boolean)
  );
  const rootMarkers = ['mods', 'bepinex', 'plugins', 'userdata', 'content', 'data'];
  if (rootMarkers.some((marker) => topLevel.has(marker))) {
    return { targetDir: gameDir, targetIsModsDir: false };
  }
  return { targetDir: modsDir, targetIsModsDir: true };
}

function applyExtractEntries(
  game: ModGameContext,
  targetDir: string,
  entries: ExtractEntry[],
  backupsRoot: string
): ExtractionResult {
  if (!isPathInside(game.gameDir, targetDir)) {
    throw new Error('La carpeta de destino de los mods no es válida');
  }
  fs.mkdirSync(targetDir, { recursive: true });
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
          backupsRoot,
          sanitizeSegment(game.gameKey),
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

  return {
    targetDir,
    files: written,
    backups: backups.map((b) => ({ file: b.file, backup: b.backup })),
  };
}

export async function extractIntoGame(params: {
  archivePath: string;
  tempExtractDir: string;
  game: ModGameContext;
  gameDir: string;
  modsDir: string;
  options: ModInstallOptions;
  fileName: string;
  backupsRoot: string;
}): Promise<ExtractionResult> {
  const { archivePath, tempExtractDir, game, gameDir, modsDir, options, fileName, backupsRoot } = params;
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
    const { targetDir, targetIsModsDir } = resolveTargetDir(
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
    return applyExtractEntries(game, targetDir, entries, backupsRoot);
  }

  if (kind === 'single') {
    const name = cleanFileName(fileName);
    const rel = normalizeArchivePath(name);
    if (!rel) throw new Error('Nombre de archivo inválido');
    const { targetDir } = resolveTargetDir(game, gameDir, modsDir, options, 'single', [rel]);
    const data = fs.readFileSync(archivePath);
    return applyExtractEntries(game, targetDir, [{ rel, data }], backupsRoot);
  }

  const extractor = await getExternalExtractor(kind);
  if (!extractor) {
    throw new Error(
      `No se encontró 7-Zip ni WinRAR para extraer archivos ${kind.toUpperCase()}. Instala 7-Zip o WinRAR en el PC.`
    );
  }
  const { entries: plan } = await listExternalArchive(archivePath, extractor);
  const { targetDir, targetIsModsDir } = resolveTargetDir(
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
  return applyExtractEntries(game, targetDir, entries, backupsRoot);
}

export function restoreAndRemoveModFiles(record: StoredInstalledMod): void {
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
      // ignore non-empty or locked dirs
    }
  }
}
