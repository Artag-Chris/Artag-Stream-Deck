import type { CameraItem, CameraStreamMode } from '@artag/contracts';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatEventTime(ts: number): string {
  if (!ts) return '-';
  const d = new Date(ts);
  return d.toLocaleTimeString('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatRelativeAgo(ts: number): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `hace ${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `hace ${mins}m`;
  const hrs = Math.floor(mins / 60);
  return `hace ${hrs}h`;
}

export interface ParsedCameraEndpoint {
  isGo2rtc: boolean;
  wsUrl: string;
  fallbackSrc: string;
  fallbackKind: 'img' | 'iframe';
}

export function resolveCameraEndpoint(
  cam: CameraItem,
  mode: CameraStreamMode
): ParsedCameraEndpoint {
  const raw = cam.url.trim();
  if (!raw) {
    return { isGo2rtc: false, wsUrl: '', fallbackSrc: 'about:blank', fallbackKind: 'iframe' };
  }

  if (/\.(mjpg|mjpeg|cgi)(\?|$)/i.test(raw) && !/\/api\/stream\.mjpeg/i.test(raw)) {
    return { isGo2rtc: false, wsUrl: '', fallbackSrc: raw, fallbackKind: 'img' };
  }

  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
    const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const srcFromUrl = parsed.searchParams.get('src') || '';
    const stream =
      mode === 'mjpeg'
        ? cam.rawStreamName || srcFromUrl || cam.streamName || 'camara_raw'
        : cam.streamName || srcFromUrl || 'camara_usb';
    const wsUrl = `${wsProto}//${parsed.host}/api/ws?src=${encodeURIComponent(stream)}`;
    const fallbackSrc = `${parsed.protocol}//${parsed.host}/stream.html?src=${encodeURIComponent(stream)}&mode=${mode}`;
    return {
      isGo2rtc: true,
      wsUrl,
      fallbackSrc,
      fallbackKind: 'iframe',
    };
  } catch {
    return { isGo2rtc: false, wsUrl: '', fallbackSrc: raw, fallbackKind: 'iframe' };
  }
}
