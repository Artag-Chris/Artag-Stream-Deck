import type http from 'http';
import type { Duplex } from 'stream';
import { WebSocketServer, type WebSocket } from 'ws';

const MAX_FRAME_BYTES = 8 * 1024 * 1024; // Supports 4K JPEG frames comfortably
const STALE_AFTER_MS = 10_000;
const MJPEG_BOUNDARY = 'artagobscam';

export interface ObsCamStatus {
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

export class ObsCamRelay {
  private readonly pushWss: WebSocketServer;
  private activeSocket: WebSocket | null = null;
  private latestFrame: Buffer | null = null;
  private deviceName = '';
  private width = 0;
  private height = 0;
  private lastFrameAt = 0;
  private frameCount = 0;
  private readonly mjpegViewers = new Set<http.ServerResponse>();

  // Rolling 2s window for FPS and bitrate telemetry
  private windowStart = Date.now();
  private windowFrames = 0;
  private windowBytes = 0;
  private measuredFps = 0;
  private measuredBitrateKbps = 0;

  constructor() {
    this.pushWss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_FRAME_BYTES,
    });
  }

  handleUpgrade(
    req: http.IncomingMessage,
    socket: Duplex,
    head: Buffer,
    parsedUrl: URL,
    deviceNameFallback: string
  ): void {
    const queryName = (parsedUrl.searchParams.get('device') || '').trim().slice(0, 64);
    const widthParam = Number(parsedUrl.searchParams.get('w') || 0);
    const heightParam = Number(parsedUrl.searchParams.get('h') || 0);

    this.pushWss.handleUpgrade(req, socket, head, (ws) => {
      this.attachProducer(ws, queryName || deviceNameFallback || 'Cámara Android', widthParam, heightParam);
    });
  }

  private attachProducer(ws: WebSocket, name: string, width: number, height: number): void {
    if (this.activeSocket && this.activeSocket !== ws) {
      try {
        this.activeSocket.close(1000, 'replaced_by_new_camera');
      } catch {
        // ignore
      }
    }
    this.activeSocket = ws;
    this.deviceName = name;
    this.width = Number.isFinite(width) && width > 0 ? Math.round(width) : 0;
    this.height = Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
    this.windowStart = Date.now();
    this.windowFrames = 0;
    this.windowBytes = 0;

    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (!isBinary) {
        this.handleMetaMessage(data);
        return;
      }
      const frame = Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.isBuffer(data)
          ? data
          : Buffer.from(data);
      if (frame.length < 4 || frame.length > MAX_FRAME_BYTES) return;
      // Basic JPEG SOI check (0xFF 0xD8)
      if (frame[0] !== 0xff || frame[1] !== 0xd8) return;
      this.pushFrame(frame);
    });

    const cleanup = () => {
      if (this.activeSocket === ws) {
        this.activeSocket = null;
        this.measuredFps = 0;
        this.measuredBitrateKbps = 0;
      }
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  }

  private handleMetaMessage(raw: Buffer | ArrayBuffer | Buffer[]): void {
    try {
      const text = (Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as ArrayBuffer))
        .toString('utf8')
        .trim();
      if (!text || text.length > 1024) return;
      const meta = JSON.parse(text) as { width?: number; height?: number; deviceName?: string };
      if (typeof meta.width === 'number' && meta.width > 0) this.width = Math.round(meta.width);
      if (typeof meta.height === 'number' && meta.height > 0) this.height = Math.round(meta.height);
      if (typeof meta.deviceName === 'string' && meta.deviceName.trim()) {
        this.deviceName = meta.deviceName.trim().slice(0, 64);
      }
    } catch {
      // Ignore malformed metadata frames
    }
  }

  pushFrame(frame: Buffer): void {
    const now = Date.now();
    this.latestFrame = frame;
    this.lastFrameAt = now;
    this.frameCount += 1;
    this.windowFrames += 1;
    this.windowBytes += frame.length;

    const elapsedMs = now - this.windowStart;
    if (elapsedMs >= 1000) {
      this.measuredFps = Math.round((this.windowFrames * 1000) / elapsedMs);
      this.measuredBitrateKbps = Math.round((this.windowBytes * 8) / elapsedMs);
      this.windowStart = now;
      this.windowFrames = 0;
      this.windowBytes = 0;
    }

    if (this.mjpegViewers.size === 0) return;
    const header = Buffer.from(
      `--${MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`,
      'ascii'
    );
    const footer = Buffer.from('\r\n', 'ascii');
    for (const res of this.mjpegViewers) {
      if (res.destroyed || res.writableEnded) {
        this.mjpegViewers.delete(res);
        continue;
      }
      // Drop frames for slow consumers instead of accumulating unbounded latency
      if (res.writableLength > MAX_FRAME_BYTES) continue;
      try {
        res.write(header);
        res.write(frame);
        res.write(footer);
      } catch {
        this.mjpegViewers.delete(res);
      }
    }
  }

  getStatus(): ObsCamStatus {
    const isFresh = this.lastFrameAt > 0 && Date.now() - this.lastFrameAt < STALE_AFTER_MS;
    const active = Boolean(this.activeSocket && this.activeSocket.readyState === 1) || isFresh;
    return {
      active,
      deviceName: active ? this.deviceName : '',
      width: this.width,
      height: this.height,
      fps: active ? this.measuredFps : 0,
      bitrateKbps: active ? this.measuredBitrateKbps : 0,
      lastFrameAt: this.lastFrameAt,
      frameCount: this.frameCount,
      viewers: this.mjpegViewers.size,
    };
  }

  serveHttp(req: http.IncomingMessage, res: http.ServerResponse, urlPath: string): boolean {
    if (req.method !== 'GET') return false;

    if (urlPath === '/api/obs-cam/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...this.getStatus() }));
      return true;
    }

    if (urlPath === '/api/obs-cam/snapshot.jpg') {
      if (!this.latestFrame) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: 'Sin señal de cámara todavía' }));
        return true;
      }
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': this.latestFrame.length,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
      res.end(this.latestFrame);
      return true;
    }

    if (urlPath === '/api/obs-cam/stream.mjpg') {
      res.writeHead(200, {
        'Content-Type': `multipart/x-mixed-replace; boundary=${MJPEG_BOUNDARY}`,
        'Cache-Control': 'no-store, no-cache, must-revalidate, pre-check=0, post-check=0, max-age=0',
        Pragma: 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      this.mjpegViewers.add(res);

      if (this.latestFrame) {
        res.write(
          `--${MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${this.latestFrame.length}\r\n\r\n`
        );
        res.write(this.latestFrame);
        res.write('\r\n');
      }

      const drop = () => {
        this.mjpegViewers.delete(res);
      };
      req.on('close', drop);
      req.on('error', drop);
      res.on('close', drop);
      res.on('error', drop);
      return true;
    }

    if (urlPath === '/api/obs-cam/view') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(OBS_VIEWER_HTML);
      return true;
    }

    return false;
  }

  close(): void {
    for (const res of this.mjpegViewers) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.mjpegViewers.clear();
    if (this.activeSocket) {
      try {
        this.activeSocket.terminate();
      } catch {
        // ignore
      }
      this.activeSocket = null;
    }
    this.pushWss.close();
  }
}

const OBS_VIEWER_HTML = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Artag OBS Cam</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #000; overflow: hidden; font-family: system-ui, sans-serif; }
    img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .waiting {
      position: fixed; inset: 0; display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 10px;
      color: rgba(255,255,255,0.65); background: #09090b; font-size: 16px;
    }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #f59e0b; animation: pulse 1.2s infinite; }
    @keyframes pulse { 0%,100% { opacity: 0.4; } 50% { opacity: 1; } }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <img id="feed" alt="" src="/api/obs-cam/stream.mjpg" />
  <div id="waiting" class="waiting hidden">
    <span class="dot"></span>
    <span>Esperando señal de Cámara OBS desde tu celular...</span>
  </div>
  <script>
    const feed = document.getElementById('feed');
    const waiting = document.getElementById('waiting');
    let retryTimer = null;
    function scheduleReload() {
      waiting.classList.remove('hidden');
      if (retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        feed.src = '/api/obs-cam/stream.mjpg?t=' + Date.now();
      }, 1500);
    }
    feed.addEventListener('load', () => waiting.classList.add('hidden'));
    feed.addEventListener('error', scheduleReload);
    setInterval(async () => {
      try {
        const res = await fetch('/api/obs-cam/status', { cache: 'no-store' });
        const st = await res.json();
        if (st.active) waiting.classList.add('hidden');
        else if (!st.frameCount) waiting.classList.remove('hidden');
      } catch {}
    }, 2500);
  </script>
</body>
</html>`;
