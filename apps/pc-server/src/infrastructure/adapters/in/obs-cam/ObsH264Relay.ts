import { spawn } from 'node:child_process';
import type http from 'node:http';

const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_VIEWER_BUFFER_BYTES = 4 * 1024 * 1024;
const STALE_AFTER_MS = 10_000;

export interface ObsH264Status {
  camId: string;
  active: boolean;
  deviceName: string;
  width: number;
  height: number;
  fps: number;
  bitrateKbps: number;
  bytesReceived: number;
  lastChunkAt: number;
  viewers: number;
}

interface H264Slot {
  camId: string;
  deviceName: string;
  width: number;
  height: number;
  fps: number;
  activeReq: http.IncomingMessage | null;
  spsPpsHeader: Buffer | null;
  bytesReceived: number;
  lastChunkAt: number;
  windowStart: number;
  windowBytes: number;
  measuredBitrateKbps: number;
  viewers: Set<http.ServerResponse>;
}

function sanitizeCamId(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 48);
  return cleaned || 'default';
}

function createSlot(camId: string): H264Slot {
  return {
    camId,
    deviceName: camId,
    width: 0,
    height: 0,
    fps: 0,
    activeReq: null,
    spsPpsHeader: null,
    bytesReceived: 0,
    lastChunkAt: 0,
    windowStart: Date.now(),
    windowBytes: 0,
    measuredBitrateKbps: 0,
    viewers: new Set<http.ServerResponse>(),
  };
}

/**
 * Pure Node.js Annex-B H.264 fan-out relay for native Android MediaCodec streams.
 * Accepts authenticated chunked HTTP POST uploads and serves video/h264 over loopback for OBS / go2rtc / VLC.
 */
export class ObsH264Relay {
  private readonly slots = new Map<string, H264Slot>();

  private getOrCreateSlot(camId: string): H264Slot {
    const id = sanitizeCamId(camId);
    let slot = this.slots.get(id);
    if (!slot) {
      slot = createSlot(id);
      this.slots.set(id, slot);
    }
    return slot;
  }

  handlePush(req: http.IncomingMessage, res: http.ServerResponse, camId: string, parsedUrl: URL): void {
    const slot = this.getOrCreateSlot(camId);
    if (slot.activeReq && slot.activeReq !== req) {
      try {
        slot.activeReq.destroy();
      } catch {
        // ignore
      }
    }
    slot.activeReq = req;
    const device = (parsedUrl.searchParams.get('device') || '').trim().slice(0, 64);
    if (device) slot.deviceName = device;
    const w = Number(parsedUrl.searchParams.get('w') || 0);
    const h = Number(parsedUrl.searchParams.get('h') || 0);
    const fps = Number(parsedUrl.searchParams.get('fps') || 0);
    if (Number.isFinite(w) && w > 0) slot.width = Math.round(w);
    if (Number.isFinite(h) && h > 0) slot.height = Math.round(h);
    if (Number.isFinite(fps) && fps > 0) slot.fps = Math.round(fps);
    slot.windowStart = Date.now();
    slot.windowBytes = 0;

    req.on('data', (raw: Buffer | string) => {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      if (!chunk.length) return;
      const now = Date.now();
      slot.lastChunkAt = now;
      slot.bytesReceived += chunk.length;
      slot.windowBytes += chunk.length;

      // Cache initial Annex-B SPS/PPS header so late-joining viewers can initialize decoder cleanly
      if (!slot.spsPpsHeader && chunk.length <= MAX_CONFIG_BYTES && chunk[0] === 0 && chunk[1] === 0) {
        slot.spsPpsHeader = Buffer.from(chunk);
      }

      const elapsedMs = now - slot.windowStart;
      if (elapsedMs >= 1000) {
        slot.measuredBitrateKbps = Math.round((slot.windowBytes * 8) / elapsedMs);
        slot.windowStart = now;
        slot.windowBytes = 0;
      }

      for (const viewer of slot.viewers) {
        if (viewer.destroyed || viewer.writableEnded) {
          slot.viewers.delete(viewer);
          continue;
        }
        if (viewer.writableLength > MAX_VIEWER_BUFFER_BYTES) continue;
        try {
          if (!viewer.destroyed && !viewer.writableEnded) {
            viewer.write(chunk);
          } else {
            slot.viewers.delete(viewer);
          }
        } catch {
          slot.viewers.delete(viewer);
        }
      }
    });

    const finish = (ok: boolean) => {
      if (slot.activeReq === req) {
        slot.activeReq = null;
        slot.measuredBitrateKbps = 0;
        slot.spsPpsHeader = null;
      }
      if (!res.writableEnded && !res.destroyed) {
        res.writeHead(ok ? 200 : 499, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok, camId: slot.camId, bytesReceived: slot.bytesReceived }));
      }
    };

    req.on('end', () => finish(true));
    req.on('close', () => finish(false));
    req.on('error', () => finish(false));
  }

  getStatus(camId: string): ObsH264Status {
    const id = sanitizeCamId(camId);
    const slot = this.slots.get(id);
    if (!slot) {
      return {
        camId: id,
        active: false,
        deviceName: id,
        width: 0,
        height: 0,
        fps: 0,
        bitrateKbps: 0,
        bytesReceived: 0,
        lastChunkAt: 0,
        viewers: 0,
      };
    }
    const isFresh = slot.lastChunkAt > 0 && Date.now() - slot.lastChunkAt < STALE_AFTER_MS;
    const active = Boolean(slot.activeReq) || isFresh;
    return {
      camId: slot.camId,
      active,
      deviceName: slot.deviceName,
      width: slot.width,
      height: slot.height,
      fps: slot.fps,
      bitrateKbps: active ? slot.measuredBitrateKbps : 0,
      bytesReceived: slot.bytesReceived,
      lastChunkAt: slot.lastChunkAt,
      viewers: slot.viewers.size,
    };
  }

  getAllStatuses(): ObsH264Status[] {
    return Array.from(this.slots.keys()).map((id) => this.getStatus(id));
  }

  serveHttp(req: http.IncomingMessage, res: http.ServerResponse, urlPath: string): boolean {
    if (req.method !== 'GET') return false;

    if (urlPath === '/api/obs-cam/h264/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, streams: this.getAllStatuses() }));
      return true;
    }

    const match = urlPath.match(/^\/api\/obs-cam\/([a-zA-Z0-9_-]+)\/(stream\.h264|stream\.ts|h264\/status|h264\/preview\.jpg)$/);
    if (!match) return false;
    const camId = sanitizeCamId(match[1]);
    const action = match[2];

    if (action === 'h264/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...this.getStatus(camId) }));
      return true;
    }

    if (action === 'stream.ts') {
      const slot = this.getOrCreateSlot(camId);
      const fps = Math.max(10, Math.min(60, slot.fps || 24));
      res.writeHead(200, {
        'Content-Type': 'video/mp2t',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      const ff = spawn(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-use_wallclock_as_timestamps',
          '1',
          '-fflags',
          '+genpts+nobuffer',
          '-flags',
          'low_delay',
          '-r',
          String(fps),
          '-f',
          'h264',
          '-i',
          'pipe:0',
          '-c:v',
          'copy',
          '-mpegts_flags',
          '+resend_headers',
          '-f',
          'mpegts',
          'pipe:1',
        ],
        { stdio: ['pipe', 'pipe', 'ignore'] }
      );
      ff.stdout.pipe(res);
      const proxyRes = ff.stdin as unknown as http.ServerResponse;
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        slot.viewers.delete(proxyRes);
        try {
          ff.stdin.end();
        } catch {
          // ignore
        }
        try {
          ff.kill('SIGKILL');
        } catch {
          // ignore
        }
      };
      ff.stdin.on('error', cleanup);
      ff.stdout.on('error', cleanup);
      ff.on('error', cleanup);
      ff.on('close', cleanup);
      req.on('close', cleanup);
      req.on('error', cleanup);
      res.on('close', cleanup);
      res.on('error', cleanup);
      if (slot.spsPpsHeader) {
        try {
          ff.stdin.write(slot.spsPpsHeader);
        } catch {
          cleanup();
          return true;
        }
      }
      slot.viewers.add(proxyRes);
      return true;
    }

    if (action === 'h264/preview.jpg') {
      const slot = this.slots.get(camId);
      if (!slot || (!slot.activeReq && Date.now() - slot.lastChunkAt >= STALE_AFTER_MS)) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Sin señal H.264' }));
        return true;
      }
      const ff = spawn(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-fflags',
          'nobuffer',
          '-analyzeduration',
          '200000',
          '-probesize',
          '200000',
          '-f',
          'h264',
          '-i',
          'pipe:0',
          '-frames:v',
          '1',
          '-f',
          'image2',
          '-q:v',
          '5',
          'pipe:1',
        ],
        { stdio: ['pipe', 'pipe', 'ignore'] }
      );
      const chunks: Buffer[] = [];
      let done = false;
      const proxyRes = ff.stdin as unknown as http.ServerResponse;
      const finish = () => {
        if (done) return;
        done = true;
        slot.viewers.delete(proxyRes);
        try {
          ff.stdin.end();
        } catch {
          // ignore
        }
        try {
          ff.kill('SIGKILL');
        } catch {
          // ignore
        }
        const jpg = Buffer.concat(chunks);
        if (!res.writableEnded && !res.destroyed) {
          if (jpg.length > 0) {
            res.writeHead(200, {
              'Content-Type': 'image/jpeg',
              'Content-Length': jpg.length,
              'Cache-Control': 'no-store',
            });
            res.end(jpg);
          } else {
            res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: 'Esperando keyframe' }));
          }
        }
      };
      const timer = setTimeout(finish, 4500);
      timer.unref?.();
      ff.stdin.on('error', () => {
        clearTimeout(timer);
        finish();
      });
      ff.stdout.on('error', () => {
        clearTimeout(timer);
        finish();
      });
      ff.stdout.on('data', (d: Buffer) => chunks.push(d));
      ff.on('close', () => {
        clearTimeout(timer);
        finish();
      });
      ff.on('error', () => {
        clearTimeout(timer);
        finish();
      });
      if (slot.spsPpsHeader) {
        try {
          ff.stdin.write(slot.spsPpsHeader);
        } catch {
          clearTimeout(timer);
          finish();
          return true;
        }
      }
      slot.viewers.add(proxyRes);
      req.on('close', () => {
        clearTimeout(timer);
        finish();
      });
      return true;
    }

    const slot = this.getOrCreateSlot(camId);
    res.writeHead(200, {
      'Content-Type': 'video/h264',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    if (slot.spsPpsHeader) {
      res.write(slot.spsPpsHeader);
    }
    slot.viewers.add(res);
    const drop = () => {
      slot.viewers.delete(res);
    };
    req.on('close', drop);
    req.on('error', drop);
    res.on('close', drop);
    res.on('error', drop);
    return true;
  }

  close(): void {
    for (const slot of this.slots.values()) {
      for (const viewer of slot.viewers) {
        try {
          viewer.end();
        } catch {
          // ignore
        }
      }
      slot.viewers.clear();
      try {
        slot.activeReq?.destroy();
      } catch {
        // ignore
      }
      slot.activeReq = null;
    }
    this.slots.clear();
  }
}
