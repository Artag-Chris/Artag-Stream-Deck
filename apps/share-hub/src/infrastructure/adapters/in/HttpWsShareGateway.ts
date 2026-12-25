import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type {
  ShareHubClientMessage,
  ShareHubServerMessage,
  SharePairRequest,
} from '@artag/contracts';
import type { ShareHubService } from '../../../application/services/ShareHubService.js';

export interface HttpWsGatewayOptions {
  host: string;
  port: number;
  allowLoopback?: boolean;
}

interface AuthedSocket {
  ws: WebSocket;
  deviceId: string;
}

export class HttpWsShareGateway {
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private readonly clients = new Set<AuthedSocket>();
  private readonly pairAttempts = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly service: ShareHubService,
    private readonly options: HttpWsGatewayOptions,
  ) {}

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });

    this.wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

    this.server.on('upgrade', (req, socket, head) => {
      const remoteIp = normalizeIp(req.socket.remoteAddress ?? '');
      if (!this.isAllowedIp(remoteIp)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      const token = url.searchParams.get('token') ?? extractBearer(req.headers.authorization);
      const device = this.service.authenticate(token ?? '', remoteIp);
      if (!device) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        void this.handleWsConnection(ws, device.id);
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.options.port, this.options.host, () => {
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    for (const c of this.clients) {
      c.ws.close();
    }
    this.clients.clear();
    if (this.wss) {
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()));
      this.wss = null;
    }
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }

  private async handleWsConnection(ws: WebSocket, deviceId: string): Promise<void> {
    const client: AuthedSocket = { ws, deviceId };
    this.clients.add(client);
    this.service.markConnected(deviceId);

    const [device, devices] = await Promise.all([
      this.service.getPublicDevice(deviceId),
      this.service.listDevices(),
    ]);

    if (device) {
      this.send(ws, {
        type: 'welcome',
        device,
        devices,
        limits: this.service.getLimits(),
        serverTime: new Date().toISOString(),
      });
    }
    await this.broadcastDevices();

    ws.on('message', (raw) => {
      void this.handleWsMessage(client, String(raw));
    });

    ws.on('close', () => {
      this.clients.delete(client);
      this.service.markDisconnected(deviceId);
      void this.broadcastDevices();
    });

    ws.on('error', () => {
      this.clients.delete(client);
      this.service.markDisconnected(deviceId);
    });
  }

  private async handleWsMessage(client: AuthedSocket, raw: string): Promise<void> {
    let msg: ShareHubClientMessage;
    try {
      msg = JSON.parse(raw) as ShareHubClientMessage;
    } catch {
      this.send(client.ws, { type: 'error', message: 'JSON inválido' });
      return;
    }

    if (msg.type === 'ping') {
      this.send(client.ws, {
        type: 'pong',
        ts: msg.ts,
        serverTime: new Date().toISOString(),
      });
      return;
    }

    if (msg.type === 'clipboard.set_sync') {
      this.service.setClipboardSync(client.deviceId, Boolean(msg.enabled));
      await this.broadcastDevices();
      return;
    }

    if (msg.type === 'clipboard.push') {
      const pushed = this.service.pushClipboard(
        client.deviceId,
        msg.content,
        msg.contentType === 'image' ? 'image' : 'text',
      );
      if (pushed) {
        this.pushToDevices(pushed.targetDeviceIds, {
          type: 'clipboard.updated',
          entry: pushed.entry,
          history: pushed.history,
        });
      }
      return;
    }

    if (msg.type === 'ack') {
      const delivery = this.service.ackDelivery(client.deviceId, msg.itemId, msg.status);
      if (delivery) {
        this.send(client.ws, { type: 'delivery.updated', delivery });
      }
      return;
    }
  }

  private pushToDevices(deviceIds: string[], message: ShareHubServerMessage): void {
    const targets = new Set(deviceIds);
    for (const c of this.clients) {
      if (targets.has(c.deviceId)) {
        this.send(c.ws, message);
      }
    }
  }

  private async broadcastDevices(): Promise<void> {
    if (this.clients.size === 0) return;
    const devices = await this.service.listDevices();
    const payload: ShareHubServerMessage = { type: 'devices.updated', devices };
    for (const c of this.clients) {
      this.send(c.ws, payload);
    }
  }

  private send(ws: WebSocket, message: ShareHubServerMessage): void {
    if (ws.readyState === 1 /* OPEN */) {
      ws.send(JSON.stringify(message));
    }
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const remoteIp = normalizeIp(req.socket.remoteAddress ?? '');
    if (!this.isAllowedIp(remoteIp)) {
      sendJson(res, 403, { ok: false, error: 'Solo accesible desde Tailscale' });
      return;
    }

    applyCorsHeaders(req, res);
    if ((req.method ?? 'GET') === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const method = req.method ?? 'GET';

    try {
      if (method === 'GET' && url.pathname === '/api/health') {
        const health = await this.service.getHealth();
        sendJson(res, 200, health);
        return;
      }

      if (method === 'POST' && url.pathname === '/api/pair/code') {
        const pairToken = extractBearer(req.headers.authorization);
        const isAuthedDevice = Boolean(pairToken && this.service.authenticate(pairToken, remoteIp));
        if (!isLoopback(remoteIp) && !isAuthedDevice) {
          sendJson(res, 403, {
            ok: false,
            error: 'Solo se permite generar códigos localmente o desde un equipo ya vinculado',
          });
          return;
        }
        const created = this.service.createPairingCode();
        sendJson(res, 200, { ok: true, ...created });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/pair') {
        if (!this.allowPairAttempt(remoteIp)) {
          sendJson(res, 429, {
            ok: false,
            error: 'Demasiados intentos de vinculación. Espera 5 minutos.',
          });
          return;
        }
        const body = (await readJsonBody(req)) as SharePairRequest;
        const result = await this.service.pairDevice(body, remoteIp);
        this.pairAttempts.delete(remoteIp);
        sendJson(res, 200, { ok: true, ...result });
        void this.broadcastDevices();
        return;
      }

      // Authenticated endpoints below
      const token = extractBearer(req.headers.authorization);
      const caller = this.service.authenticate(token ?? '', remoteIp);
      if (!caller) {
        sendJson(res, 401, { ok: false, error: 'No autorizado' });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/devices') {
        const devices = await this.service.listDevices();
        sendJson(res, 200, { ok: true, devices });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/storage/stats') {
        const stats = await this.service.getStorageStats();
        sendJson(res, 200, { ok: true, stats });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/clipboard') {
        sendJson(res, 200, { ok: true, history: this.service.getClipboardHistory() });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/clipboard') {
        const body = (await readJsonBody(req)) as { content?: string; contentType?: 'text' | 'image' };
        const pushed = this.service.pushClipboard(
          caller.id,
          String(body.content ?? ''),
          body.contentType === 'image' ? 'image' : 'text',
        );
        if (pushed) {
          this.pushToDevices(pushed.targetDeviceIds, {
            type: 'clipboard.updated',
            entry: pushed.entry,
            history: pushed.history,
          });
        }
        sendJson(res, 200, { ok: true, history: this.service.getClipboardHistory() });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/inbox') {
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || 50)));
        const items = this.service.listInbox(caller.id, limit);
        sendJson(res, 200, { ok: true, items });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/items') {
        const body = (await readJsonBody(req)) as {
          targetDeviceIds?: string[];
          kind?: 'text' | 'link';
          title?: string;
          textContent?: string;
        };
        const { item, deliveryDeviceIds } = this.service.sendTextItem(caller.id, {
          targetDeviceIds: body.targetDeviceIds,
          kind: body.kind,
          title: body.title,
          textContent: String(body.textContent ?? ''),
        });
        this.pushToDevices(deliveryDeviceIds, { type: 'item.new', item });
        sendJson(res, 200, { ok: true, item, deliveryDeviceIds });
        return;
      }

      const ackMatch = /^\/api\/items\/([^/]+)\/ack$/.exec(url.pathname);
      if (method === 'POST' && ackMatch) {
        const body = (await readJsonBody(req)) as { status?: 'delivered' | 'read' };
        const status = body.status === 'read' ? 'read' : 'delivered';
        const delivery = this.service.ackDelivery(caller.id, decodeURIComponent(ackMatch[1]!), status);
        if (!delivery) {
          sendJson(res, 404, { ok: false, error: 'Elemento no encontrado en tu bandeja' });
          return;
        }
        sendJson(res, 200, { ok: true, delivery });
        return;
      }

      const itemDelMatch = /^\/api\/items\/([^/]+)$/.exec(url.pathname);
      if (method === 'DELETE' && itemDelMatch) {
        const ok = this.service.deleteInboxItem(caller.id, decodeURIComponent(itemDelMatch[1]!));
        sendJson(res, ok ? 200 : 404, { ok });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/files') {
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || 100)));
        const items = this.service.listAllFiles(limit);
        sendJson(res, 200, { ok: true, items });
        return;
      }

      const fileDeleteMatch = /^\/api\/files\/([^/]+)$/.exec(url.pathname);
      if (method === 'DELETE' && fileDeleteMatch) {
        const ok = await this.service.deleteHubFile(decodeURIComponent(fileDeleteMatch[1]!));
        sendJson(res, ok ? 200 : 404, { ok });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/files/init') {
        const body = (await readJsonBody(req)) as {
          fileName?: string;
          fileSize?: number;
          mimeType?: string;
          sha256?: string;
          title?: string;
          targetDeviceIds?: string[];
        };
        const result = await this.service.initFileUpload(caller.id, {
          fileName: String(body.fileName ?? ''),
          fileSize: Number(body.fileSize ?? 0),
          mimeType: body.mimeType,
          sha256: body.sha256,
          title: body.title,
          targetDeviceIds: body.targetDeviceIds,
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      const fileCompleteMatch = /^\/api\/files\/([^/]+)\/complete$/.exec(url.pathname);
      if (method === 'POST' && fileCompleteMatch) {
        const completed = this.service.completeFileUpload(
          caller.id,
          decodeURIComponent(fileCompleteMatch[1]!),
        );
        if (!completed) {
          sendJson(res, 404, { ok: false, error: 'Archivo no encontrado' });
          return;
        }
        this.pushToDevices(completed.deliveryDeviceIds, {
          type: 'item.new',
          item: completed.item,
        });
        sendJson(res, 200, { ok: true, item: completed.item });
        return;
      }

      const fileDownloadMatch = /^\/api\/files\/([^/]+)\/download$/.exec(url.pathname);
      if (method === 'GET' && fileDownloadMatch) {
        const result = this.service.getFileDownloadUrl(
          caller.id,
          decodeURIComponent(fileDownloadMatch[1]!),
        );
        if (!result) {
          sendJson(res, 404, { ok: false, error: 'Archivo no encontrado en tu bandeja' });
          return;
        }
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      const revokeMatch = /^\/api\/devices\/([^/]+)\/revoke$/.exec(url.pathname);
      if (method === 'POST' && revokeMatch) {
        const ok = this.service.revokeDevice(decodeURIComponent(revokeMatch[1]!));
        if (!ok) {
          sendJson(res, 404, { ok: false, error: 'Dispositivo no encontrado' });
          return;
        }
        // Disconnect revoked device immediately
        for (const c of this.clients) {
          if (c.deviceId === decodeURIComponent(revokeMatch[1]!)) {
            c.ws.close(4003, 'Revocado');
          }
        }
        void this.broadcastDevices();
        sendJson(res, 200, { ok: true });
        return;
      }

      const wakeMatch = /^\/api\/devices\/([^/]+)\/wake$/.exec(url.pathname);
      if (method === 'POST' && wakeMatch) {
        const result = await this.service.wakeDevice(decodeURIComponent(wakeMatch[1]!));
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Ruta no encontrada' });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: (err as Error).message });
    }
  }

  private isAllowedIp(ip: string): boolean {
    if (isLoopback(ip)) {
      return this.options.allowLoopback !== false;
    }
    return isTailscaleCgnat(ip);
  }

  private allowPairAttempt(ip: string): boolean {
    const windowMs = 5 * 60 * 1000;
    const maxAttempts = 8;
    const now = Date.now();
    const rec = this.pairAttempts.get(ip);
    if (!rec || now - rec.windowStart > windowMs) {
      this.pairAttempts.set(ip, { count: 1, windowStart: now });
      return true;
    }
    if (rec.count >= maxAttempts) return false;
    rec.count += 1;
    return true;
  }
}

function normalizeIp(ip: string): string {
  return ip.replace(/^::ffff:/, '').trim();
}

function isLoopback(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1';
}

function isTailscaleCgnat(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  return parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127;
}

function extractBearer(authHeader?: string): string | null {
  if (!authHeader) return null;
  const m = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return m ? m[1]!.trim() : null;
}

const ALLOWED_SHARE_ORIGINS = new Set([
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'http://127.0.0.1',
  'https://127.0.0.1',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...String(process.env.SHARE_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
]);

function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_SHARE_ORIGINS.has(origin)) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > 64 * 1024) {
      throw new Error('Body demasiado grande');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}
