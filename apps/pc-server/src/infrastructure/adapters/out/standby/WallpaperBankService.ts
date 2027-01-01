import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { StandbyWallpaperItem } from '@artag/contracts';

const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;
const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const SAFE_FILE_RE = /^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/;

function defaultWallpapersDir(): string {
  const base = process.env.APPDATA || path.join(os.homedir(), '.artag-stream-deck');
  return path.join(base, 'ArtagStreamDeck', 'wallpapers');
}

function sanitizeFileName(raw: string): string | null {
  const base = path.basename(String(raw || '').trim());
  if (!SAFE_FILE_RE.test(base)) return null;
  if (base.includes('..')) return null;
  return base;
}

function extFromContentType(ct: string, fallbackUrl: string): string {
  const lower = ct.toLowerCase();
  if (lower.includes('png')) return '.png';
  if (lower.includes('webp')) return '.webp';
  if (lower.includes('jpeg') || lower.includes('jpg')) return '.jpg';
  const urlExt = path.extname(new URL(fallbackUrl).pathname).toLowerCase();
  return ALLOWED_EXTS.has(urlExt) ? urlExt : '.jpg';
}

export function mimeForWallpaperFile(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

export interface WallpaperBankPort {
  searchWallhaven(query: string, darkOnly?: boolean): Promise<StandbyWallpaperItem[]>;
  fetchBingDaily(): Promise<StandbyWallpaperItem>;
  downloadToCache(item: { id: string; source: 'wallhaven' | 'bing'; title: string; imageUrl: string }): Promise<StandbyWallpaperItem>;
  listLocal(): StandbyWallpaperItem[];
  deleteLocal(fileName: string): boolean;
  resolveLocalPath(fileName: string): string | null;
}

export class WallpaperBankService implements WallpaperBankPort {
  private readonly dir: string;

  constructor(customDir?: string) {
    this.dir = customDir || defaultWallpapersDir();
  }

  private ensureDir(): void {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  async searchWallhaven(query: string, darkOnly = true): Promise<StandbyWallpaperItem[]> {
    const q = query.trim().slice(0, 80) || 'minimal dark';
    const url = new URL('https://wallhaven.cc/api/v1/search');
    url.searchParams.set('q', q);
    url.searchParams.set('purity', '100'); // SFW only
    url.searchParams.set('categories', '110'); // General + Anime
    url.searchParams.set('ratios', '16x9,16x10');
    url.searchParams.set('atleast', '1280x720');
    url.searchParams.set('sorting', 'toplist');
    if (darkOnly) {
      url.searchParams.set('colors', '000000');
    }

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'ArtagStreamDeck/2.2' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`Wallhaven respondió HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      data?: Array<{
        id?: string;
        path?: string;
        thumbs?: { small?: string; original?: string; large?: string };
        category?: string;
      }>;
    };
    const rows = Array.isArray(json.data) ? json.data.slice(0, 12) : [];
    return rows
      .filter((r) => Boolean(r.id && r.path && r.thumbs))
      .map((r) => ({
        id: `wh-${r.id}`,
        source: 'wallhaven' as const,
        title: `${q} #${r.id}`,
        thumbUrl: r.thumbs!.large || r.thumbs!.original || r.thumbs!.small || r.path!,
        imageUrl: r.path!,
      }));
  }

  async fetchBingDaily(): Promise<StandbyWallpaperItem> {
    const res = await fetch(
      'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=es-ES',
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) {
      throw new Error(`Bing Daily respondió HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      images?: Array<{ url?: string; urlbase?: string; title?: string; startdate?: string }>;
    };
    const img = json.images?.[0];
    if (!img?.url) {
      throw new Error('No se encontró imagen diaria de Bing');
    }
    const fullUrl = img.url.startsWith('http') ? img.url : `https://www.bing.com${img.url}`;
    const id = `bing-${img.startdate || 'today'}`;
    return {
      id,
      source: 'bing',
      title: img.title || 'Bing del día',
      thumbUrl: fullUrl,
      imageUrl: fullUrl,
    };
  }

  async downloadToCache(item: {
    id: string;
    source: 'wallhaven' | 'bing';
    title: string;
    imageUrl: string;
  }): Promise<StandbyWallpaperItem> {
    const parsed = new URL(item.imageUrl);
    if (parsed.protocol !== 'https:') {
      throw new Error('Solo se permiten URLs HTTPS de bancos de wallpapers');
    }
    const res = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'ArtagStreamDeck/2.2' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Error descargando imagen (HTTP ${res.status})`);
    }
    const ct = res.headers.get('content-type') || '';
    if (!ct.toLowerCase().startsWith('image/')) {
      throw new Error('El recurso descargado no es una imagen válida');
    }
    const lenHeader = Number(res.headers.get('content-length') || 0);
    if (lenHeader > MAX_WALLPAPER_BYTES) {
      throw new Error('Imagen demasiado pesada (máximo 8 MB)');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_WALLPAPER_BYTES) {
      throw new Error('Tamaño de imagen inválido');
    }

    this.ensureDir();
    const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `wp-${Date.now()}`;
    const ext = extFromContentType(ct, parsed.toString());
    const fileName = `${safeId}${ext}`;
    const dest = path.join(this.dir, fileName);
    const tmp = `${dest}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);

    const localUrl = `/api/standby/wallpapers/${encodeURIComponent(fileName)}`;
    return {
      id: safeId,
      source: item.source,
      title: item.title || fileName,
      thumbUrl: localUrl,
      imageUrl: localUrl,
      localFile: fileName,
    };
  }

  listLocal(): StandbyWallpaperItem[] {
    try {
      this.ensureDir();
      return fs
        .readdirSync(this.dir)
        .map((f) => sanitizeFileName(f))
        .filter((f): f is string => Boolean(f))
        .sort((a, b) => {
          const sa = fs.statSync(path.join(this.dir, a)).mtimeMs;
          const sb = fs.statSync(path.join(this.dir, b)).mtimeMs;
          return sb - sa;
        })
        .map((fileName) => {
          const localUrl = `/api/standby/wallpapers/${encodeURIComponent(fileName)}`;
          return {
            id: path.basename(fileName, path.extname(fileName)),
            source: 'local' as const,
            title: fileName,
            thumbUrl: localUrl,
            imageUrl: localUrl,
            localFile: fileName,
          };
        });
    } catch {
      return [];
    }
  }

  deleteLocal(fileName: string): boolean {
    const safe = sanitizeFileName(fileName);
    if (!safe) return false;
    try {
      const target = path.join(this.dir, safe);
      if (!fs.existsSync(target)) return false;
      fs.unlinkSync(target);
      return true;
    } catch {
      return false;
    }
  }

  resolveLocalPath(fileName: string): string | null {
    const safe = sanitizeFileName(fileName);
    if (!safe) return null;
    const full = path.join(this.dir, safe);
    if (!fs.existsSync(full)) return null;
    return full;
  }
}
