import type { YouTubeVideoResult } from '@artag/contracts';
import type { YouTubeSearchPort } from '../../../../domain/ports/out/YouTubeSearchPort.js';

interface YtTextRun {
  text?: string;
}

interface YtTextField {
  simpleText?: string;
  runs?: YtTextRun[];
}

interface YtVideoRenderer {
  videoId?: string;
  title?: YtTextField;
  ownerText?: YtTextField;
  longBylineText?: YtTextField;
  lengthText?: YtTextField;
  thumbnail?: {
    thumbnails?: Array<{ url?: string }>;
  };
}

function readYtText(field?: YtTextField): string {
  if (!field) return '';
  if (field.simpleText) return field.simpleText;
  if (Array.isArray(field.runs)) {
    return field.runs.map((r) => r.text ?? '').join('');
  }
  return '';
}

function collectVideoRenderers(node: unknown, out: YtVideoRenderer[], limit: number): void {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectVideoRenderers(item, out, limit);
      if (out.length >= limit) break;
    }
    return;
  }

  const record = node as Record<string, unknown>;
  if (record.videoRenderer && typeof record.videoRenderer === 'object') {
    out.push(record.videoRenderer as YtVideoRenderer);
    if (out.length >= limit) return;
  }

  for (const val of Object.values(record)) {
    if (val && typeof val === 'object') {
      collectVideoRenderers(val, out, limit);
      if (out.length >= limit) break;
    }
  }
}

export class YouTubeSearchAdapter implements YouTubeSearchPort {
  async search(query: string, limit = 10): Promise<YouTubeVideoResult[]> {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
    });

    if (!res.ok) {
      throw new Error(`YouTube search HTTP ${res.status}`);
    }

    const html = await res.text();
    const marker = 'var ytInitialData = ';
    const startIdx = html.indexOf(marker);
    if (startIdx === -1) {
      throw new Error('No se pudieron leer resultados de YouTube');
    }

    const jsonStart = startIdx + marker.length;
    const endIdx = html.indexOf(';</script>', jsonStart);
    if (endIdx === -1) {
      throw new Error('Formato inesperado de búsqueda en YouTube');
    }

    const data = JSON.parse(html.slice(jsonStart, endIdx)) as unknown;
    const renderers: YtVideoRenderer[] = [];
    collectVideoRenderers(data, renderers, limit * 2);

    const seen = new Set<string>();
    const results: YouTubeVideoResult[] = [];

    for (const r of renderers) {
      const videoId = r.videoId;
      if (!videoId || seen.has(videoId)) continue;
      seen.add(videoId);

      const title = readYtText(r.title);
      if (!title) continue;

      const channel = readYtText(r.ownerText) || readYtText(r.longBylineText) || 'YouTube';
      const duration = readYtText(r.lengthText) || 'EN VIVO';
      const thumbs = r.thumbnail?.thumbnails ?? [];
      const thumbnail =
        thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

      results.push({
        videoId,
        title,
        channel,
        duration,
        thumbnail,
        url: `https://www.youtube.com/watch?v=${videoId}`,
      });

      if (results.length >= limit) break;
    }

    return results;
  }
}
