import fs from 'fs';
import type { ModSource } from '@artag/contracts';
import { MAX_DOWNLOAD_BYTES, USER_AGENT, validateDownloadUrl } from './modUtils.js';

export async function downloadToFile(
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
