import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import type { ScreenshotInfo } from '@artag/contracts';
import type {
  ScreenshotFile,
  ScreenshotPort,
} from '../../../../domain/ports/out/ScreenshotPort.js';

const MAX_LIST_LIMIT = 60;
const DEFAULT_LIST_LIMIT = 24;
const THUMB_WIDTH = 640;
const CAPTURE_TIMEOUT_MS = 30000;

interface LocalScreenshotAdapterOptions {
  directory?: string;
  /** Ruta explícita a ffmpeg; por defecto se usa el del PATH o el enlace de WinGet. */
  ffmpegPath?: string;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function localAppDataDir(): string {
  return process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
}

/**
 * Busca ffmpeg en: opción explícita > variable ARTAG_FFMPEG_PATH > PATH ("ffmpeg")
 * > enlace de WinGet (donde suele instalarlo `winget install Gyan.FFmpeg`).
 */
export function resolveFfmpegBinary(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.ARTAG_FFMPEG_PATH,
    'ffmpeg',
    path.join(localAppDataDir(), 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
  ].filter((v): v is string => Boolean(v && v.trim()));

  for (const candidate of candidates) {
    if (candidate === 'ffmpeg') return candidate;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // seguir con el siguiente candidato
    }
  }
  return 'ffmpeg';
}

function runFfmpeg(
  binary: string,
  args: string[],
  timeout = CAPTURE_TIMEOUT_MS
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      args,
      { timeout, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, _stdout, stderr) => {
        if (!err) {
          resolve();
          return;
        }
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          reject(
            new Error(
              'No se encontró ffmpeg para capturar la pantalla. Instálalo con: winget install Gyan.FFmpeg'
            )
          );
          return;
        }
        const detail = String(stderr || err.message || '').trim().split(/\r?\n/).pop() || '';
        reject(new Error(detail || 'ffmpeg no pudo capturar la pantalla'));
      }
    );
  });
}

function readPngSize(filePath: string): { width: number; height: number } {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(24);
      const read = fs.readSync(fd, head, 0, 24, 0);
      if (
        read >= 24 &&
        head[0] === 0x89 &&
        head[1] === 0x50 &&
        head[2] === 0x4e &&
        head[3] === 0x47
      ) {
        return {
          width: head.readUInt32BE(16),
          height: head.readUInt32BE(20),
        };
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // ignore y devolver 0x0
  }
  return { width: 0, height: 0 };
}

function isSafeMediaId(id: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,140}$/.test(id) &&
    !id.includes('..') &&
    /\.(png|jpe?g)$/i.test(id)
  );
}

export class LocalScreenshotAdapter implements ScreenshotPort {
  private readonly dir: string;
  private readonly ffmpeg: string;
  private captureSeq = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: LocalScreenshotAdapterOptions = {}) {
    this.dir = options.directory || path.join(localAppDataDir(), 'ArtagStreamDeck', 'screenshots');
    this.ffmpeg = resolveFfmpegBinary(options.ffmpegPath);
  }

  private ensureDir(): void {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  private nextIds(): { id: string; thumbId: string } {
    const now = new Date();
    this.captureSeq = (this.captureSeq + 1) % 1000;
    const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}_${pad2(
      now.getHours()
    )}${pad2(now.getMinutes())}${pad2(now.getSeconds())}_${String(now.getMilliseconds()).padStart(
      3,
      '0'
    )}_${String(this.captureSeq).padStart(3, '0')}`;
    const id = `shot_${stamp}.png`;
    return { id, thumbId: `shot_${stamp}.thumb.jpg` };
  }

  private captureWithFfmpeg(pngPath: string): Promise<void> {
    // ffmpeg (gdigrab) captura el escritorio virtual completo sin abrir ventanas ni usar PowerShell.
    return runFfmpeg(this.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'gdigrab',
      '-framerate',
      '1',
      '-i',
      'desktop',
      '-frames:v',
      '1',
      '-y',
      pngPath,
    ]);
  }

  private async makeThumb(pngPath: string, thumbPath: string): Promise<boolean> {
    try {
      await runFfmpeg(
        this.ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-i',
          pngPath,
          '-vf',
          `scale=${THUMB_WIDTH}:-2:force_original_aspect_ratio=decrease`,
          '-q:v',
          '4',
          thumbPath,
        ],
        CAPTURE_TIMEOUT_MS
      );
      return fs.existsSync(thumbPath);
    } catch {
      return false;
    }
  }

  async capture(): Promise<ScreenshotInfo> {
    // Serializar capturas para evitar dos ffmpeg simultáneos sobre el mismo escritorio.
    const run = this.queue.then(() => this.performCapture());
    this.queue = run.catch(() => {});
    return run;
  }

  private async performCapture(): Promise<ScreenshotInfo> {
    this.ensureDir();
    const { id, thumbId } = this.nextIds();
    const pngPath = path.join(this.dir, id);
    const thumbPath = path.join(this.dir, thumbId);

    try {
      await this.captureWithFfmpeg(pngPath);
      if (!fs.existsSync(pngPath)) {
        throw new Error('La captura no se guardó correctamente');
      }
      const size = readPngSize(pngPath);
      if (!size.width || !size.height) {
        throw new Error('El archivo de captura no es un PNG válido');
      }
      const hasThumb = await this.makeThumb(pngPath, thumbPath);
      const stat = fs.statSync(pngPath);
      return {
        id,
        thumbId: hasThumb ? thumbId : id,
        capturedAt: Date.now(),
        width: size.width,
        height: size.height,
        sizeBytes: stat.size,
      };
    } catch (err) {
      for (const file of [pngPath, thumbPath]) {
        try {
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } catch {
          // limpieza best-effort
        }
      }
      throw err;
    }
  }

  async list(limit = DEFAULT_LIST_LIMIT): Promise<ScreenshotInfo[]> {
    if (!fs.existsSync(this.dir)) return [];
    const max = Math.max(1, Math.min(MAX_LIST_LIMIT, Math.floor(limit) || DEFAULT_LIST_LIMIT));
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    const shots: Array<{ name: string; stat: fs.Stats; width: number; height: number }> = [];
    for (const name of names) {
      if (!/\.png$/i.test(name) || /\.thumb\./i.test(name)) continue;
      if (!isSafeMediaId(name)) continue;
      const full = path.join(this.dir, name);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        const size = readPngSize(full);
        if (!size.width || !size.height) continue;
        shots.push({ name, stat, width: size.width, height: size.height });
      } catch {
        // archivo desaparecido o ilegible: se omite
      }
    }
    shots.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    return shots.slice(0, max).map((shot) => {
      const thumbName = shot.name.replace(/\.png$/i, '.thumb.jpg');
      const hasThumb = fs.existsSync(path.join(this.dir, thumbName));
      return {
        id: shot.name,
        thumbId: hasThumb ? thumbName : shot.name,
        capturedAt: Math.round(shot.stat.mtimeMs),
        width: shot.width,
        height: shot.height,
        sizeBytes: shot.stat.size,
      };
    });
  }

  async read(id: string): Promise<ScreenshotFile | null> {
    const clean = String(id || '').trim();
    if (!isSafeMediaId(clean)) return null;
    const base = path.resolve(this.dir);
    const target = path.resolve(base, clean);
    if (!target.startsWith(base + path.sep)) return null;
    try {
      const stat = fs.statSync(target);
      if (!stat.isFile()) return null;
      const data = await fs.promises.readFile(target);
      const contentType = /\.jpe?g$/i.test(clean) ? 'image/jpeg' : 'image/png';
      return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), contentType };
    } catch {
      return null;
    }
  }

  async openFolder(): Promise<void> {
    this.ensureDir();
    try {
      const child = spawn('explorer.exe', [this.dir], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.on('error', () => {});
      child.unref();
    } catch {
      // si Explorer no está disponible no debe romper la UI
    }
  }
}
