import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientToServerMessage, ServerToClientMessage } from '@artag/contracts';
import type { DeckUseCases } from '../../../../domain/ports/in/DeckUseCases.js';
import type { AuthPort, DeviceRole, PairedDevice } from '../../../../domain/ports/out/AuthPort.js';
import {
  hasRequiredRole,
  normalizeDeviceRole,
  requiredRoleForAction,
} from '../../../utils/authPolicy.js';
import type { ScreenshotPort } from '../../../../domain/ports/out/ScreenshotPort.js';
import type { RemoteDesktopPort } from '../../../../domain/ports/out/RemoteDesktopPort.js';
import type { BrowserBridgeAdapter } from '../../out/browser/BrowserBridgeAdapter.js';
import { ObsCamRelay } from '../obs-cam/ObsCamRelay.js';
import { ObsH264Relay } from '../obs-cam/ObsH264Relay.js';
import { WallpaperBankService, mimeForWallpaperFile } from '../../out/standby/WallpaperBankService.js';

const ALLOWED_ORIGINS = new Set([
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'http://127.0.0.1',
  'https://127.0.0.1',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const EXTENSION_ORIGIN_RE = /^(chrome|moz|ms-browser)-extension:\/\/[a-z0-9-]+$/i;
const MAX_CLIENT_WS_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_BRIDGE_WS_PAYLOAD_BYTES = 5 * 1024 * 1024;
const MAX_WS_BUFFERED_BYTES = 8 * 1024 * 1024;
const CLIENT_RATE_WINDOW_MS = 1000;
const CLIENT_RATE_MAX_MESSAGES = 60;
const MIN_FREE_DISK_MARGIN_BYTES = 100 * 1024 * 1024;

function isLoopbackAddress(remoteAddress?: string): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

function isLoopbackHostHeader(hostHeader?: string): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return false;
  try {
    const parsed = new URL(`http://${trimmed}`);
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return true;
  return ALLOWED_ORIGINS.has(origin);
}

function isExtensionOrigin(origin?: string): boolean {
  if (!origin) return false;
  return EXTENSION_ORIGIN_RE.test(origin.trim());
}

function isLoopbackHttpAllowed(req: http.IncomingMessage): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  if (!isLoopbackHostHeader(req.headers.host)) return false;
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(origin)) return false;
  return true;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const WS_SUBPROTOCOL = 'artag-deck';
const WS_TOKEN_PROTOCOL_PREFIX = 'artag.token.';
const MAX_WS_SUBPROTOCOL_TOKEN_LEN = 512;

function extractSubprotocolToken(req: http.IncomingMessage): string {
  const raw = req.headers['sec-websocket-protocol'];
  if (!raw) return '';
  const header = Array.isArray(raw) ? raw.join(',') : raw;
  for (const part of header.split(',')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(WS_TOKEN_PROTOCOL_PREFIX)) {
      const encoded = trimmed.slice(WS_TOKEN_PROTOCOL_PREFIX.length);
      if (!encoded || encoded.length > MAX_WS_SUBPROTOCOL_TOKEN_LEN) return '';
      try {
        return decodeURIComponent(encoded).trim();
      } catch {
        return '';
      }
    }
  }
  return '';
}

function extractBearerToken(req: http.IncomingMessage, parsedUrl?: URL): string {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const protoToken = extractSubprotocolToken(req);
  if (protoToken) return protoToken;
  if (parsedUrl && process.env.ARTAG_ALLOW_QUERY_TOKEN !== '0') {
    return (parsedUrl.searchParams.get('token') || '').trim();
  }
  return '';
}

function readJsonBody(req: http.IncomingMessage, maxBytes = 8192): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export class WebSocketGateway {
  private readonly httpServer: http.Server | https.Server;
  private readonly tlsEnabled: boolean;
  private readonly clientWss: WebSocketServer;
  private readonly bridgeWss: WebSocketServer;
  private readonly obsH264Relay = new ObsH264Relay();
  private readonly obsCamRelay = new ObsCamRelay(() => this.obsH264Relay.getAllStatuses());
  private readonly wallpaperBank = new WallpaperBankService();
  private readonly clients = new Set<WebSocket>();
  private readonly aliveClients = new WeakMap<WebSocket, boolean>();
  private readonly clientRoles = new WeakMap<WebSocket, DeviceRole>();
  private readonly clientDeviceIds = new WeakMap<WebSocket, string>();
  private readonly clientRates = new WeakMap<WebSocket, { windowStart: number; count: number }>();
  private readonly bridgeToken = (process.env.ARTAG_BRIDGE_TOKEN || '').trim();
  private telemetryTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeState: (() => void) | null = null;

  constructor(
    private readonly useCases: DeckUseCases,
    private readonly bridgeAdapter: BrowserBridgeAdapter,
    private readonly auth: AuthPort,
    private readonly serverVersion = '2.2.0',
    private readonly bootMode = false,
    private readonly onHandoffRequest?: () => void,
    private readonly screenshotPort?: ScreenshotPort,
    private readonly remoteDesktopPort?: RemoteDesktopPort
  ) {
    const certPath = (process.env.ARTAG_TLS_CERT || '').trim();
    const keyPath = (process.env.ARTAG_TLS_KEY || '').trim();
    if (certPath && keyPath && fs.existsSync(certPath) && fs.existsSync(keyPath)) {
      this.httpServer = https.createServer(
        { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) },
        (req, res) => {
          void this.handleHttp(req, res);
        }
      );
      this.tlsEnabled = true;
    } else {
      this.httpServer = http.createServer((req, res) => {
        void this.handleHttp(req, res);
      });
      this.tlsEnabled = false;
    }
    this.clientWss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_CLIENT_WS_PAYLOAD_BYTES,
      handleProtocols: (protocols) => (protocols.has(WS_SUBPROTOCOL) ? WS_SUBPROTOCOL : false),
    });
    this.bridgeWss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_BRIDGE_WS_PAYLOAD_BYTES,
    });

    this.httpServer.on('upgrade', (req, socket, head) => {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      const urlPath = parsedUrl.pathname;
      const origin = req.headers.origin;

      if (urlPath === '/ws/client') {
        if (!isAllowedOrigin(origin)) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }

        let authedDevice: PairedDevice | null = null;
        if (this.auth.isAuthRequired()) {
          const token = extractBearerToken(req, parsedUrl);
          authedDevice = this.auth.verifyToken(token);
          if (!authedDevice) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
          }
        }

        this.clientWss.handleUpgrade(req, socket, head, (ws) => {
          this.clientWss.emit('connection', ws, req, authedDevice);
        });
      } else if (urlPath === '/ws/obs-cam/push') {
        if (!isAllowedOrigin(origin)) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
        let authedDevice: PairedDevice | null = null;
        if (this.auth.isAuthRequired()) {
          const token = extractBearerToken(req, parsedUrl);
          authedDevice = this.auth.verifyToken(token);
          if (!authedDevice) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
          }
        }
        this.obsCamRelay.handleUpgrade(
          req,
          socket,
          head,
          parsedUrl,
          authedDevice?.name || 'Cámara Android'
        );
      } else if (urlPath === '/ws/bridge') {
        if (
          !isLoopbackAddress(req.socket.remoteAddress) ||
          !isLoopbackHostHeader(req.headers.host) ||
          !isExtensionOrigin(origin)
        ) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
        if (this.bridgeToken) {
          const provided = extractBearerToken(req, parsedUrl);
          if (!provided || !timingSafeEqualStr(provided, this.bridgeToken)) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
          }
        }
        this.bridgeWss.handleUpgrade(req, socket, head, (ws) => {
          this.bridgeWss.emit('connection', ws, req);
        });
      } else {
        socket.destroy();
      }
    });

    this.clientWss.on('connection', (ws: WebSocket, _req: http.IncomingMessage, device?: PairedDevice | null) =>
      this.handleClientConnection(ws, device ?? null)
    );
    this.bridgeWss.on('connection', (ws) => {
      console.log('[Bridge] Extensión de navegador conectada (loopback)');
      this.bridgeAdapter.attachSocket(ws);
      this.broadcastTelemetry();
      ws.on('close', () => {
        console.log('[Bridge] Extensión de navegador desconectada');
        this.broadcastTelemetry();
      });
    });

    this.unsubscribeState = this.useCases.onModuleStateChange((moduleId, state) => {
      this.broadcast({ type: 'module:state', moduleId, state });
    });
  }

  start(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        this.httpServer.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        this.httpServer.removeListener('error', onError);
        this.telemetryTimer = setInterval(() => this.broadcastTelemetry(), 2500);
        this.heartbeatTimer = setInterval(() => this.pruneDeadClients(), 30_000);
        resolve();
      };
      this.httpServer.once('error', onError);
      this.httpServer.once('listening', onListening);
      this.httpServer.listen(port, '0.0.0.0');
    });
  }

  stop(): void {
    if (this.telemetryTimer) {
      clearInterval(this.telemetryTimer);
      this.telemetryTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.unsubscribeState) {
      this.unsubscribeState();
      this.unsubscribeState = null;
    }
    for (const client of this.clients) {
      try {
        client.terminate();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
    this.obsCamRelay.close();
    this.obsH264Relay.close();
    this.clientWss.close();
    this.bridgeWss.close();
    this.httpServer.close();
  }

  getClientCount(): number {
    return this.clients.size;
  }

  private pruneDeadClients(): void {
    for (const ws of this.clients) {
      if (ws.readyState !== ws.OPEN) {
        this.clients.delete(ws);
        continue;
      }
      if (this.aliveClients.get(ws) === false) {
        console.log(`[Client] Cerrando socket zombi sin pong (activos: ${this.clients.size - 1})`);
        this.clients.delete(ws);
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      this.aliveClients.set(ws, false);
      try {
        ws.ping();
      } catch {
        this.clients.delete(ws);
      }
    }
  }

  private getHttpRole(req: http.IncomingMessage, parsedUrl: URL): DeviceRole | null {
    if (!this.auth.isAuthRequired()) return 'admin';
    if (isLoopbackHttpAllowed(req)) return 'admin';
    const token = extractBearerToken(req, parsedUrl);
    const device = this.auth.verifyToken(token);
    if (!device) return null;
    return normalizeDeviceRole(device.role, 'control');
  }

  private requireHttpRole(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    parsedUrl: URL,
    required: DeviceRole
  ): boolean {
    const role = this.getHttpRole(req, parsedUrl);
    if (!role) {
      this.sendJson(res, 401, { ok: false, error: 'No autorizado' });
      return false;
    }
    if (!hasRequiredRole(role, required)) {
      this.sendJson(res, 403, { ok: false, error: `Requiere rol ${required}` });
      return false;
    }
    return true;
  }

  private isHttpAuthorized(req: http.IncomingMessage, parsedUrl: URL): boolean {
    return this.getHttpRole(req, parsedUrl) !== null;
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const urlPath = parsedUrl.pathname;

    // Ping público mínimo (sin exponer hostname ni telemetría)
    if (req.method === 'GET' && urlPath === '/api/ping') {
      this.sendJson(res, 200, {
        ok: true,
        service: 'artag-stream-deck-server',
        version: this.serverVersion,
        authRequired: this.auth.isAuthRequired(),
        tlsEnabled: this.tlsEnabled,
        bootMode: this.bootMode,
      });
      return;
    }

    // Cached Standby wallpapers served locally over LAN (no external traffic from clock device)
    const wpMatch = urlPath.match(/^\/api\/standby\/wallpapers\/([^/]+)$/);
    if (wpMatch && req.method === 'GET') {
      const fileName = decodeURIComponent(wpMatch[1]);
      const fullPath = this.wallpaperBank.resolveLocalPath(fileName);
      if (!fullPath) {
        this.sendJson(res, 404, { ok: false, error: 'Wallpaper not found' });
        return;
      }
      const data = fs.readFileSync(fullPath);
      res.writeHead(200, {
        'Content-Type': mimeForWallpaperFile(fileName),
        'Content-Length': data.length,
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(data);
      return;
    }

    // Authenticated native Android H.264 chunked HTTP push
    const h264PushMatch = urlPath.match(/^\/api\/obs-cam\/([a-zA-Z0-9_-]+)\/h264\/push$/);
    if (h264PushMatch && req.method === 'POST') {
      if (this.auth.isAuthRequired()) {
        const token = extractBearerToken(req, parsedUrl);
        const authedDevice = this.auth.verifyToken(token);
        if (!authedDevice) {
          this.sendJson(res, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
      }
      this.obsH264Relay.handlePush(req, res, h264PushMatch[1], parsedUrl);
      return;
    }

    // OBS Cam local viewer & MJPEG / H.264 stream (solo loopback por privacidad)
    if (urlPath === '/api/obs-cam' || urlPath.startsWith('/api/obs-cam/')) {
      if (!isLoopbackAddress(req.socket.remoteAddress)) {
        this.sendJson(res, 403, { ok: false, error: 'Solo accesible desde este PC (loopback)' });
        return;
      }
      if (this.obsH264Relay.serveHttp(req, res, urlPath)) {
        return;
      }
      if (this.obsCamRelay.serveHttp(req, res, urlPath)) {
        return;
      }
    }

    // Handoff interno (solo loopback validado con Host/Origin)
    if (req.method === 'POST' && urlPath === '/api/internal/handoff') {
      if (!isLoopbackHttpAllowed(req)) {
        this.sendJson(res, 403, { ok: false, error: 'Solo permitido desde loopback' });
        return;
      }
      if (!this.bootMode) {
        this.sendJson(res, 200, { ok: true, handoff: false, reason: 'not_boot_mode' });
        return;
      }
      console.log('[BootMode] Sesión de usuario iniciada: cediendo puerto al servidor principal...');
      this.sendJson(res, 200, { ok: true, handoff: true });
      setTimeout(() => {
        this.onHandoffRequest?.();
      }, 150);
      return;
    }

    // Emparejamiento con código de 6 dígitos (con rate limit por IP)
    if (req.method === 'POST' && urlPath === '/api/pair') {
      if (origin && !isAllowedOrigin(origin)) {
        this.sendJson(res, 403, { ok: false, error: 'Origen no permitido' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const code = typeof body.code === 'string' ? body.code : '';
        const deviceName = typeof body.deviceName === 'string' ? body.deviceName : 'Dispositivo móvil';
        const remoteIp = req.socket.remoteAddress || 'unknown';
        const result = this.auth.redeemPairingCode(code, deviceName, remoteIp);
        if (!result.ok) {
          this.sendJson(res, result.status, { ok: false, error: result.error });
          return;
        }
        console.log(`[Auth] Dispositivo vinculado: ${result.device.name} (${result.device.id})`);
        this.sendJson(res, 200, {
          ok: true,
          token: result.token,
          device: result.device,
        });
      } catch (err) {
        this.sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Solicitud inválida',
        });
      }
      return;
    }

    // Generar nuevo código de emparejamiento (solo loopback validado o admin; default: control)
    if (req.method === 'POST' && urlPath === '/api/pair/code') {
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
        this.sendJson(res, 403, { ok: false, error: 'Origen no permitido' });
        return;
      }
      if (!this.requireHttpRole(req, res, parsedUrl, 'admin')) return;
      let role: DeviceRole = 'control';
      try {
        const body = await readJsonBody(req);
        if (body.role !== undefined) role = normalizeDeviceRole(body.role, 'control');
      } catch {
        // default to least-privilege control if body is empty
      }
      const info = this.auth.createPairingCode(undefined, role);
      if (process.stdout.isTTY) {
        console.log(`[Auth] Nuevo código de emparejamiento (${role}): ${info.code} (válido 5 min)`);
      } else {
        console.log(`[Auth] Nuevo código de emparejamiento generado (rol: ${role}, válido 5 min)`);
      }
      this.sendJson(res, 200, { ok: true, code: info.code, expiresAt: info.expiresAt, role: info.role ?? role });
      return;
    }

    // Renombrar dispositivo vinculado (solo admin)
    if (req.method === 'POST' && /^\/api\/devices\/[^/]+\/name$/.test(urlPath)) {
      if (!this.requireHttpRole(req, res, parsedUrl, 'admin')) return;
      const deviceId = decodeURIComponent(
        urlPath.slice('/api/devices/'.length, -'/name'.length)
      );
      if (typeof this.auth.renameDevice !== 'function') {
        this.sendJson(res, 501, { ok: false, error: 'Renombrar no soportado' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 48) : '';
        if (!name) {
          this.sendJson(res, 400, { ok: false, error: 'Nombre inválido' });
          return;
        }
        const ok = this.auth.renameDevice(deviceId, name);
        this.sendJson(res, ok ? 200 : 404, { ok, name });
      } catch (err) {
        this.sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Solicitud inválida' });
      }
      return;
    }

    // Cambiar rol de un dispositivo vinculado (solo admin, aplica en vivo a sockets abiertos)
    if (req.method === 'POST' && /^\/api\/devices\/[^/]+\/role$/.test(urlPath)) {
      if (!this.requireHttpRole(req, res, parsedUrl, 'admin')) return;
      const deviceId = decodeURIComponent(
        urlPath.slice('/api/devices/'.length, -'/role'.length)
      );
      if (typeof this.auth.setDeviceRole !== 'function') {
        this.sendJson(res, 501, { ok: false, error: 'Roles no soportados' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        if (body.role !== 'admin' && body.role !== 'control' && body.role !== 'viewer') {
          this.sendJson(res, 400, { ok: false, error: 'Rol inválido (admin | control | viewer)' });
          return;
        }
        const ok = this.auth.setDeviceRole(deviceId, body.role);
        if (ok) this.updateDeviceSocketsRole(deviceId, body.role);
        this.sendJson(res, ok ? 200 : 404, { ok, role: body.role });
      } catch (err) {
        this.sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Solicitud inválida' });
      }
      return;
    }

    // Listar dispositivos vinculados (activePairing solo visible desde loopback)
    if (req.method === 'GET' && urlPath === '/api/devices') {
      if (!this.isHttpAuthorized(req, parsedUrl)) {
        this.sendJson(res, 401, { ok: false, error: 'No autorizado' });
        return;
      }
      const callerToken = extractBearerToken(req, parsedUrl);
      const callerDevice = callerToken ? this.auth.verifyToken(callerToken) : null;
      const onlineIds = new Set<string>();
      for (const ws of this.clients) {
        const id = this.clientDeviceIds.get(ws);
        if (id && ws.readyState === ws.OPEN) onlineIds.add(id);
      }
      const payload: Record<string, unknown> = {
        ok: true,
        currentDeviceId: callerDevice?.id ?? null,
        devices: this.auth.listDevices().map((d) => ({
          ...d,
          online: onlineIds.has(d.id),
        })),
      };
      if (isLoopbackHttpAllowed(req)) {
        payload.activePairing = this.auth.getActivePairingCode();
      }
      this.sendJson(res, 200, payload);
      return;
    }

    // Revocar dispositivo vinculado (solo admin, cierra sockets abiertos del dispositivo)
    if (req.method === 'DELETE' && urlPath.startsWith('/api/devices/')) {
      if (!this.requireHttpRole(req, res, parsedUrl, 'admin')) return;
      const deviceId = decodeURIComponent(urlPath.slice('/api/devices/'.length));
      const revoked = this.auth.revokeDevice(deviceId);
      if (revoked) this.disconnectDeviceSockets(deviceId);
      this.sendJson(res, revoked ? 200 : 404, { ok: revoked });
      return;
    }

    // Endpoints protegidos (requieren token válido o loopback)
    if (req.method === 'GET' && urlPath === '/api/health') {
      if (!this.isHttpAuthorized(req, parsedUrl)) {
        this.sendJson(res, 401, { ok: false, error: 'No autorizado' });
        return;
      }
      this.sendJson(res, 200, {
        ok: true,
        service: 'artag-stream-deck-server',
        version: this.serverVersion,
        telemetry: this.useCases.getTelemetry(),
      });
      return;
    }

    if (req.method === 'GET' && urlPath === '/api/modules') {
      if (!this.isHttpAuthorized(req, parsedUrl)) {
        this.sendJson(res, 401, { ok: false, error: 'No autorizado' });
        return;
      }
      this.sendJson(res, 200, {
        ok: true,
        modules: this.useCases.listModules(),
        states: this.useCases.getAllStates(),
      });
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/share/upload') {
      if (!this.requireHttpRole(req, res, parsedUrl, 'control')) return;
      const maxUploadBytes = Number(process.env.ARTAG_SHARE_MAX_BYTES || 10 * 1024 * 1024 * 1024);
      const declaredLen = Number(req.headers['content-length'] || 0);
      if (declaredLen > maxUploadBytes) {
        this.sendJson(res, 413, { ok: false, error: 'El archivo supera el límite máximo (10 GB)' });
        req.resume();
        return;
      }
      const rawName = (parsedUrl.searchParams.get('name') || 'archivo.bin').trim();
      const safeName =
        path
          .basename(rawName.replace(/\\/g, '/'))
          .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_')
          .replace(/^\.+/, '')
          .trim()
          .slice(0, 140) || 'archivo.bin';
      const target = (parsedUrl.searchParams.get('target') || '').trim();
      const targetDeviceIds = target && target !== 'all' ? [target] : [];

      const uploadsDir = path.join(os.homedir(), 'Downloads', 'ArtagShare');
      fs.mkdirSync(uploadsDir, { recursive: true });
      if (declaredLen > 0 && typeof fs.statfsSync === 'function') {
        try {
          const statFs = fs.statfsSync(uploadsDir);
          const freeBytes = Number(statFs.bavail) * Number(statFs.bsize);
          if (Number.isFinite(freeBytes) && freeBytes - MIN_FREE_DISK_MARGIN_BYTES < declaredLen) {
            this.sendJson(res, 507, {
              ok: false,
              error: 'Espacio insuficiente en disco para recibir el archivo',
            });
            req.resume();
            return;
          }
        } catch {
          // ignore statfs unsupported errors
        }
      }
      const savedPath = path.join(uploadsDir, safeName);

      try {
        const outStream = fs.createWriteStream(savedPath);
        let receivedBytes = 0;
        req.on('data', (chunk: Buffer) => {
          receivedBytes += chunk.length;
          if (receivedBytes > maxUploadBytes) {
            req.destroy(new Error('El archivo supera el límite máximo (10 GB)'));
          }
        });
        await pipeline(req, outStream);
        const result = await this.useCases.executeAction('share', 'send_file', {
          filePath: savedPath,
          targetDeviceIds,
          title: safeName,
        });
        this.sendJson(res, result.ok ? 200 : 400, {
          ...result,
          savedPath,
          fileName: safeName,
        });
      } catch (err) {
        try {
          if (fs.existsSync(savedPath)) fs.unlinkSync(savedPath);
        } catch {
          // ignore cleanup errors
        }
        const msg = (err as Error).message;
        const status = /límite máximo/.test(msg) ? 413 : 500;
        this.sendJson(res, status, { ok: false, error: msg });
      }
      return;
    }

    // Capturas de pantalla del PC: lista y descarga autenticada (requiere rol control)
    if (req.method === 'GET' && urlPath === '/api/screenshots') {
      if (!this.requireHttpRole(req, res, parsedUrl, 'control')) return;
      if (!this.screenshotPort) {
        this.sendJson(res, 404, { ok: false, error: 'Capturas no disponibles' });
        return;
      }
      const screenshots = await this.screenshotPort.list().catch(() => []);
      this.sendJson(res, 200, { ok: true, screenshots });
      return;
    }

    if (req.method === 'GET' && urlPath.startsWith('/api/screenshots/')) {
      if (!this.requireHttpRole(req, res, parsedUrl, 'control')) return;
      if (!this.screenshotPort) {
        this.sendJson(res, 404, { ok: false, error: 'Capturas no disponibles' });
        return;
      }
      let id = '';
      try {
        id = decodeURIComponent(urlPath.slice('/api/screenshots/'.length));
      } catch {
        id = '';
      }
      const file = id ? await this.screenshotPort.read(id).catch(() => null) : null;
      if (!file) {
        this.sendJson(res, 404, { ok: false, error: 'Captura no encontrada' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': file.contentType,
        'Content-Length': file.data.byteLength,
        'Cache-Control': 'private, max-age=30',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `inline; filename="${id.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
      });
      res.end(Buffer.from(file.data));
      return;
    }

    // Escritorio remoto: fotograma JPEG en vivo del escritorio del PC (requiere rol control)
    if (req.method === 'GET' && urlPath === '/api/desktop/frame') {
      if (!this.requireHttpRole(req, res, parsedUrl, 'control')) return;
      if (!this.remoteDesktopPort) {
        this.sendJson(res, 404, { ok: false, error: 'Escritorio remoto no disponible' });
        return;
      }
      try {
        const frame = await this.remoteDesktopPort.getFrame();
        res.writeHead(200, {
          'Content-Type': frame.contentType,
          'Content-Length': frame.data.byteLength,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Desktop-Width': String(frame.width),
          'X-Desktop-Height': String(frame.height),
        });
        res.end(Buffer.from(frame.data));
      } catch (err) {
        this.sendJson(res, 503, {
          ok: false,
          error: err instanceof Error ? err.message : 'Escritorio del PC no disponible',
        });
      }
      return;
    }

    this.sendJson(res, 404, { ok: false, error: 'Not found' });
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(body));
  }

  private disconnectDeviceSockets(deviceId: string): void {
    for (const ws of this.clients) {
      if (this.clientDeviceIds.get(ws) === deviceId) {
        this.clients.delete(ws);
        this.clientRoles.delete(ws);
        this.clientDeviceIds.delete(ws);
        try {
          ws.close(4001, 'Dispositivo revocado');
        } catch {
          try {
            ws.terminate();
          } catch {
            // ignore
          }
        }
      }
    }
  }

  private updateDeviceSocketsRole(deviceId: string, role: DeviceRole): void {
    for (const ws of this.clients) {
      if (this.clientDeviceIds.get(ws) === deviceId) {
        this.clientRoles.set(ws, role);
      }
    }
  }

  private handleClientConnection(ws: WebSocket, device: PairedDevice | null): void {
    this.clients.add(ws);
    this.aliveClients.set(ws, true);
    this.clientRoles.set(ws, device ? normalizeDeviceRole(device.role, 'control') : 'admin');
    if (device?.id) this.clientDeviceIds.set(ws, device.id);
    const label = device ? device.name : 'dev-unauthenticated';
    console.log(`[Client] Dispositivo conectado: ${label} (activos: ${this.clients.size})`);

    ws.on('pong', () => {
      this.aliveClients.set(ws, true);
    });
    ws.on('error', (err) => {
      console.error(`[Client] Error en socket (${label}):`, err.message);
    });

    this.send(ws, {
      type: 'hello',
      serverVersion: this.serverVersion,
      modules: this.useCases.listModules(),
      states: this.useCases.getAllStates(),
      telemetry: this.useCases.getTelemetry(),
    });

    ws.on('message', async (raw) => {
      const now = Date.now();
      let rate = this.clientRates.get(ws);
      if (!rate || now - rate.windowStart >= CLIENT_RATE_WINDOW_MS) {
        rate = { windowStart: now, count: 0 };
        this.clientRates.set(ws, rate);
      }
      rate.count += 1;
      if (rate.count > CLIENT_RATE_MAX_MESSAGES) {
        this.send(ws, {
          type: 'error',
          error: 'Demasiadas solicitudes por segundo',
        });
        return;
      }
      try {
        const msg = JSON.parse(raw.toString('utf8')) as ClientToServerMessage;
        await this.handleClientMessage(ws, msg);
      } catch (err) {
        this.send(ws, {
          type: 'error',
          error: err instanceof Error ? err.message : 'Mensaje inválido',
        });
      }
    });

    ws.on('close', () => {
      this.clients.delete(ws);
      console.log(`[Client] Dispositivo desconectado: ${label} (activos: ${this.clients.size})`);
    });
  }

  private async handleClientMessage(ws: WebSocket, msg: ClientToServerMessage): Promise<void> {
    switch (msg.type) {
      case 'ping':
        this.send(ws, { type: 'pong', ts: msg.ts });
        return;

      case 'modules:list':
        this.send(ws, {
          type: 'modules:list:result',
          requestId: msg.requestId,
          modules: this.useCases.listModules(),
        });
        return;

      case 'module:open': {
        const { result, state } = await this.useCases.openModule(msg.moduleId);
        this.send(ws, {
          type: 'module:opened',
          requestId: msg.requestId,
          moduleId: msg.moduleId,
          result,
          state,
        });
        return;
      }

      case 'module:action': {
        const role = this.clientRoles.get(ws) ?? 'viewer';
        const required = requiredRoleForAction(msg.moduleId, msg.action);
        if (!hasRequiredRole(role, required)) {
          this.send(ws, {
            type: 'action:result',
            requestId: msg.requestId,
            moduleId: msg.moduleId,
            action: msg.action,
            result: { ok: false, error: `Permisos insuficientes (requiere rol ${required})` },
          });
          return;
        }
        const result = await this.useCases.executeAction(msg.moduleId, msg.action, msg.payload);
        this.send(ws, {
          type: 'action:result',
          requestId: msg.requestId,
          moduleId: msg.moduleId,
          action: msg.action,
          result,
        });
        return;
      }
    }
  }

  private send(ws: WebSocket, msg: ServerToClientMessage): void {
    if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_WS_BUFFERED_BYTES) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcast(msg: ServerToClientMessage): void {
    const raw = JSON.stringify(msg);
    for (const client of this.clients) {
      if (client.readyState === client.OPEN && client.bufferedAmount < MAX_WS_BUFFERED_BYTES) {
        client.send(raw);
      }
    }
  }

  private broadcastTelemetry(): void {
    if (this.clients.size === 0) return;
    this.broadcast({
      type: 'telemetry',
      telemetry: this.useCases.getTelemetry(),
    });
  }
}
