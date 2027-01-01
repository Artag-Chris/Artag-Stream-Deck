import fs from 'node:fs';
import type http from 'node:http';
import type { AuthPort } from '../../../../domain/ports/out/AuthPort.js';
import type { ObsCamRelay } from '../obs-cam/ObsCamRelay.js';
import type { ObsH264Relay } from '../obs-cam/ObsH264Relay.js';
import {
  mimeForWallpaperFile,
  type WallpaperBankPort,
} from '../../out/standby/WallpaperBankService.js';

export interface MediaRoutesContext {
  auth: AuthPort;
  wallpaperBank: WallpaperBankPort;
  obsCamRelay: ObsCamRelay;
  obsH264Relay: ObsH264Relay;
  isLoopback: (addr?: string) => boolean;
  extractToken: (req: http.IncomingMessage, parsedUrl: URL) => string;
  sendJson: (res: http.ServerResponse, status: number, body: unknown) => void;
}

/**
 * Handles Standby cached wallpapers and OBS Cam (MJPEG + H.264) HTTP endpoints.
 * Returns true if the request was handled.
 */
export function handleHttpMediaRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  urlPath: string,
  parsedUrl: URL,
  ctx: MediaRoutesContext
): boolean {
  // Cached Standby wallpapers served locally over LAN
  const wpMatch = urlPath.match(/^\/api\/standby\/wallpapers\/([^/]+)$/);
  if (wpMatch && req.method === 'GET') {
    const fileName = decodeURIComponent(wpMatch[1]);
    const fullPath = ctx.wallpaperBank.resolveLocalPath(fileName);
    if (!fullPath) {
      ctx.sendJson(res, 404, { ok: false, error: 'Wallpaper not found' });
      return true;
    }
    const data = fs.readFileSync(fullPath);
    res.writeHead(200, {
      'Content-Type': mimeForWallpaperFile(fileName),
      'Content-Length': data.length,
      'Cache-Control': 'public, max-age=86400',
    });
    res.end(data);
    return true;
  }

  // Authenticated native Android H.264 chunked HTTP push
  const h264PushMatch = urlPath.match(/^\/api\/obs-cam\/([a-zA-Z0-9_-]+)\/h264\/push$/);
  if (h264PushMatch && req.method === 'POST') {
    if (ctx.auth.isAuthRequired()) {
      const token = ctx.extractToken(req, parsedUrl);
      const authedDevice = ctx.auth.verifyToken(token);
      if (!authedDevice) {
        ctx.sendJson(res, 401, { ok: false, error: 'Unauthorized' });
        return true;
      }
    }
    ctx.obsH264Relay.handlePush(req, res, h264PushMatch[1], parsedUrl);
    return true;
  }

  // OBS Cam local viewer & MJPEG / H.264 streams (loopback-only for privacy)
  if (urlPath === '/api/obs-cam' || urlPath.startsWith('/api/obs-cam/')) {
    if (!ctx.isLoopback(req.socket.remoteAddress)) {
      ctx.sendJson(res, 403, { ok: false, error: 'Solo accesible desde este PC (loopback)' });
      return true;
    }
    if (ctx.obsH264Relay.serveHttp(req, res, urlPath)) return true;
    if (ctx.obsCamRelay.serveHttp(req, res, urlPath)) return true;
  }

  return false;
}
