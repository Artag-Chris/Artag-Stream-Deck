import type http from 'http';
import type { Duplex } from 'stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { buildObsDashboardHtml, buildObsViewerHtml } from './obsCamTemplates.js';

const MAX_FRAME_BYTES = 8 * 1024 * 1024; // Supports 4K JPEG frames comfortably
const STALE_AFTER_MS = 10_000;
const MJPEG_BOUNDARY = 'artagobscam';

export interface ObsCamStatus {
  camId: string;
  active: boolean;
  deviceName: string;
  width: number;
  height: number;
  fps: number;
  bitrateKbps: number;
  lastFrameAt: number;
  frameCount: number;
  viewers: number;
}

interface StreamSlot {
  camId: string;
  activeSocket: WebSocket | null;
  latestFrame: Buffer | null;
  deviceName: string;
  width: number;
  height: number;
  lastFrameAt: number;
  frameCount: number;
  mjpegViewers: Set<http.ServerResponse>;
  windowStart: number;
  windowFrames: number;
  windowBytes: number;
  measuredFps: number;
  measuredBitrateKbps: number;
}

function sanitizeCamId(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 48);
  return cleaned || 'default';
}

function createSlot(camId: string): StreamSlot {
  return {
    camId,
    activeSocket: null,
    latestFrame: null,
    deviceName: '',
    width: 0,
    height: 0,
    lastFrameAt: 0,
    frameCount: 0,
    mjpegViewers: new Set<http.ServerResponse>(),
    windowStart: Date.now(),
    windowFrames: 0,
    windowBytes: 0,
    measuredFps: 0,
    measuredBitrateKbps: 0,
  };
}

import type { ObsH264Status } from './ObsH264Relay.js';

export class ObsCamRelay {
  private readonly pushWss: WebSocketServer;
  private readonly slots = new Map<string, StreamSlot>();
  private lastActiveCamId = 'default';
  private getH264Streams: (() => ObsH264Status[]) | null = null;

  constructor(getH264Streams?: () => ObsH264Status[]) {
    this.getH264Streams = getH264Streams || null;
    this.pushWss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_FRAME_BYTES,
    });
  }

  private getOrCreateSlot(camId: string): StreamSlot {
    const id = sanitizeCamId(camId);
    let slot = this.slots.get(id);
    if (!slot) {
      slot = createSlot(id);
      this.slots.set(id, slot);
    }
    return slot;
  }

  private resolveReadSlot(camId?: string): StreamSlot | null {
    if (camId) {
      return this.slots.get(sanitizeCamId(camId)) || null;
    }
    const last = this.slots.get(this.lastActiveCamId);
    if (last && (last.activeSocket?.readyState === 1 || last.latestFrame)) return last;
    for (const slot of this.slots.values()) {
      if (slot.activeSocket?.readyState === 1 || slot.latestFrame) return slot;
    }
    return null;
  }

  handleUpgrade(
    req: http.IncomingMessage,
    socket: Duplex,
    head: Buffer,
    parsedUrl: URL,
    deviceNameFallback: string
  ): void {
    const camId = sanitizeCamId(parsedUrl.searchParams.get('camId') || 'default');
    const queryName = (parsedUrl.searchParams.get('device') || '').trim().slice(0, 64);
    const widthParam = Number(parsedUrl.searchParams.get('w') || 0);
    const heightParam = Number(parsedUrl.searchParams.get('h') || 0);

    this.pushWss.handleUpgrade(req, socket, head, (ws) => {
      this.attachProducer(
        camId,
        ws,
        queryName || deviceNameFallback || 'CÃ¡mara Android',
        widthParam,
        heightParam
      );
    });
  }

  private attachProducer(
    camId: string,
    ws: WebSocket,
    name: string,
    width: number,
    height: number
  ): void {
    const slot = this.getOrCreateSlot(camId);
    if (slot.activeSocket && slot.activeSocket !== ws) {
      try {
        slot.activeSocket.close(1000, 'replaced_by_new_camera');
      } catch {
        // ignore
      }
    }
    slot.activeSocket = ws;
    slot.deviceName = name;
    slot.width = Number.isFinite(width) && width > 0 ? Math.round(width) : 0;
    slot.height = Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
    slot.windowStart = Date.now();
    slot.windowFrames = 0;
    slot.windowBytes = 0;
    this.lastActiveCamId = slot.camId;

    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (!isBinary) {
        this.handleMetaMessage(slot, data);
        return;
      }
      const frame = Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.isBuffer(data)
          ? data
          : Buffer.from(data);
      if (frame.length < 4 || frame.length > MAX_FRAME_BYTES) return;
      if (frame[0] !== 0xff || frame[1] !== 0xd8) return;
      this.pushFrameToSlot(slot, frame);
    });

    const cleanup = () => {
      if (slot.activeSocket === ws) {
        slot.activeSocket = null;
        slot.latestFrame = null;
        slot.measuredFps = 0;
        slot.measuredBitrateKbps = 0;
      }
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  }

  private handleMetaMessage(slot: StreamSlot, raw: Buffer | ArrayBuffer | Buffer[]): void {
    try {
      const text = (Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as ArrayBuffer))
        .toString('utf8')
        .trim();
      if (!text || text.length > 1024) return;
      const meta = JSON.parse(text) as { width?: number; height?: number; deviceName?: string };
      if (typeof meta.width === 'number' && meta.width > 0) slot.width = Math.round(meta.width);
      if (typeof meta.height === 'number' && meta.height > 0) slot.height = Math.round(meta.height);
      if (typeof meta.deviceName === 'string' && meta.deviceName.trim()) {
        slot.deviceName = meta.deviceName.trim().slice(0, 64);
      }
    } catch {
      // Ignore malformed metadata frames
    }
  }

  pushFrame(frame: Buffer, camId = 'default'): void {
    const slot = this.getOrCreateSlot(camId);
    this.lastActiveCamId = slot.camId;
    this.pushFrameToSlot(slot, frame);
  }

  private pushFrameToSlot(slot: StreamSlot, frame: Buffer): void {
    const now = Date.now();
    slot.latestFrame = frame;
    slot.lastFrameAt = now;
    slot.frameCount += 1;
    slot.windowFrames += 1;
    slot.windowBytes += frame.length;
    this.lastActiveCamId = slot.camId;

    const elapsedMs = now - slot.windowStart;
    if (elapsedMs >= 1000) {
      slot.measuredFps = Math.round((slot.windowFrames * 1000) / elapsedMs);
      slot.measuredBitrateKbps = Math.round((slot.windowBytes * 8) / elapsedMs);
      slot.windowStart = now;
      slot.windowFrames = 0;
      slot.windowBytes = 0;
    }

    if (slot.mjpegViewers.size === 0) return;
    const header = Buffer.from(
      `--${MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`,
      'ascii'
    );
    const footer = Buffer.from('\r\n', 'ascii');
    for (const res of slot.mjpegViewers) {
      if (res.destroyed || res.writableEnded) {
        slot.mjpegViewers.delete(res);
        continue;
      }
      if (res.writableLength > MAX_FRAME_BYTES) continue;
      try {
        res.write(header);
        res.write(frame);
        res.write(footer);
      } catch {
        slot.mjpegViewers.delete(res);
      }
    }
  }

  private slotToStatus(slot: StreamSlot | null, fallbackCamId = 'default'): ObsCamStatus {
    if (!slot) {
      return {
        camId: fallbackCamId,
        active: false,
        deviceName: '',
        width: 0,
        height: 0,
        fps: 0,
        bitrateKbps: 0,
        lastFrameAt: 0,
        frameCount: 0,
        viewers: 0,
      };
    }
    const isFresh = slot.lastFrameAt > 0 && Date.now() - slot.lastFrameAt < STALE_AFTER_MS;
    const active = Boolean(slot.activeSocket && slot.activeSocket.readyState === 1) || isFresh;
    return {
      camId: slot.camId,
      active,
      deviceName: slot.deviceName || slot.camId,
      width: slot.width,
      height: slot.height,
      fps: active ? slot.measuredFps : 0,
      bitrateKbps: active ? slot.measuredBitrateKbps : 0,
      lastFrameAt: slot.lastFrameAt,
      frameCount: slot.frameCount,
      viewers: slot.mjpegViewers.size,
    };
  }

  getStatus(camId?: string): ObsCamStatus {
    return this.slotToStatus(this.resolveReadSlot(camId), camId ? sanitizeCamId(camId) : 'default');
  }

  getAllStatuses(): ObsCamStatus[] {
    return Array.from(this.slots.values()).map((s) => this.slotToStatus(s, s.camId));
  }

  serveHttp(req: http.IncomingMessage, res: http.ServerResponse, urlPath: string): boolean {
    if (req.method !== 'GET') return false;

    const cleanPath = urlPath.replace(/\/+$/, '') || '/';
    if (cleanPath === '/api/obs-cam') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(buildObsDashboardHtml());
      return true;
    }

    const bareCamMatch = cleanPath.match(/^\/api\/obs-cam\/([a-zA-Z0-9_-]+)$/);
    const perCamMatch = cleanPath.match(/^\/api\/obs-cam\/([a-zA-Z0-9_-]+)\/(status|snapshot\.jpg|stream\.mjpg|view)$/);
    const reserved = new Set(['status', 'snapshot.jpg', 'stream.mjpg', 'view']);
    const bareCamId = bareCamMatch && !reserved.has(bareCamMatch[1]) ? sanitizeCamId(bareCamMatch[1]) : undefined;

    const camId = perCamMatch ? sanitizeCamId(perCamMatch[1]) : bareCamId;
    const action = perCamMatch
      ? perCamMatch[2]
      : bareCamId
        ? 'view'
        : cleanPath === '/api/obs-cam/status'
          ? 'status'
          : cleanPath === '/api/obs-cam/snapshot.jpg'
            ? 'snapshot.jpg'
            : cleanPath === '/api/obs-cam/stream.mjpg'
              ? 'stream.mjpg'
              : cleanPath === '/api/obs-cam/view'
                ? 'view'
                : null;

    if (!action) return false;

    if (action === 'status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      const payload = camId
        ? { ok: true, ...this.getStatus(camId) }
        : {
            ok: true,
            ...this.getStatus(),
            streams: this.getAllStatuses(),
            h264Streams: this.getH264Streams ? this.getH264Streams() : [],
          };
      res.end(JSON.stringify(payload));
      return true;
    }

    const slot = camId ? this.getOrCreateSlot(camId) : this.resolveReadSlot();

    if (action === 'snapshot.jpg') {
      if (!slot?.latestFrame) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: 'Sin seÃ±al de cÃ¡mara todavÃ­a' }));
        return true;
      }
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': slot.latestFrame.length,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
      res.end(slot.latestFrame);
      return true;
    }

    if (action === 'stream.mjpg') {
      const target = slot || this.getOrCreateSlot('default');
      res.writeHead(200, {
        'Content-Type': `multipart/x-mixed-replace; boundary=${MJPEG_BOUNDARY}`,
        'Cache-Control': 'no-store, no-cache, must-revalidate, pre-check=0, post-check=0, max-age=0',
        Pragma: 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      target.mjpegViewers.add(res);

      if (target.latestFrame) {
        res.write(
          `--${MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${target.latestFrame.length}\r\n\r\n`
        );
        res.write(target.latestFrame);
        res.write('\r\n');
      }

      const drop = () => {
        target.mjpegViewers.delete(res);
      };
      req.on('close', drop);
      req.on('error', drop);
      res.on('close', drop);
      res.on('error', drop);
      return true;
    }

    if (action === 'view') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      const base = camId ? `/api/obs-cam/${camId}` : '/api/obs-cam';
      res.end(buildObsViewerHtml(base));
      return true;
    }

    return false;
  }

  close(): void {
    for (const slot of this.slots.values()) {
      for (const res of slot.mjpegViewers) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      slot.mjpegViewers.clear();
      if (slot.activeSocket) {
        try {
          slot.activeSocket.terminate();
        } catch {
          // ignore
        }
        slot.activeSocket = null;
      }
    }
    this.slots.clear();
    this.pushWss.close();
  }
}
