import http from 'http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientToServerMessage, ServerToClientMessage } from '@artag/contracts';
import type { DeckUseCases } from '../../../../domain/ports/in/DeckUseCases.js';
import type { BrowserBridgeAdapter } from '../../out/browser/BrowserBridgeAdapter.js';

export class WebSocketGateway {
  private readonly httpServer: http.Server;
  private readonly clientWss: WebSocketServer;
  private readonly bridgeWss: WebSocketServer;
  private readonly clients = new Set<WebSocket>();
  private telemetryTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeState: (() => void) | null = null;

  constructor(
    private readonly useCases: DeckUseCases,
    private readonly bridgeAdapter: BrowserBridgeAdapter,
    private readonly serverVersion = '2.0.0'
  ) {
    this.httpServer = http.createServer((req, res) => this.handleHttp(req, res));
    this.clientWss = new WebSocketServer({ noServer: true });
    this.bridgeWss = new WebSocketServer({ noServer: true });

    const requiredToken = process.env.ARTAG_TOKEN?.trim() || '';

    this.httpServer.on('upgrade', (req, socket, head) => {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      const urlPath = parsedUrl.pathname;

      if (urlPath === '/ws/client') {
        if (requiredToken && parsedUrl.searchParams.get('token') !== requiredToken) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        this.clientWss.handleUpgrade(req, socket, head, (ws) => {
          this.clientWss.emit('connection', ws, req);
        });
      } else if (urlPath === '/ws/bridge') {
        this.bridgeWss.handleUpgrade(req, socket, head, (ws) => {
          this.bridgeWss.emit('connection', ws, req);
        });
      } else {
        socket.destroy();
      }
    });

    this.clientWss.on('connection', (ws) => this.handleClientConnection(ws));
    this.bridgeWss.on('connection', (ws) => {
      console.log('[Bridge] Extensión de navegador conectada');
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
    return new Promise((resolve) => {
      this.httpServer.listen(port, '0.0.0.0', () => {
        this.telemetryTimer = setInterval(() => this.broadcastTelemetry(), 2500);
        resolve();
      });
    });
  }

  stop(): void {
    if (this.telemetryTimer) clearInterval(this.telemetryTimer);
    if (this.unsubscribeState) this.unsubscribeState();
    this.clientWss.close();
    this.bridgeWss.close();
    this.httpServer.close();
  }

  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && urlPath === '/api/health') {
      this.sendJson(res, 200, {
        ok: true,
        service: 'artag-stream-deck-server',
        version: this.serverVersion,
        telemetry: this.useCases.getTelemetry(),
      });
      return;
    }

    if (req.method === 'GET' && urlPath === '/api/modules') {
      this.sendJson(res, 200, {
        ok: true,
        modules: this.useCases.listModules(),
        states: this.useCases.getAllStates(),
      });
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

  private handleClientConnection(ws: WebSocket): void {
    this.clients.add(ws);
    console.log(`[Client] Tablet conectada (activos: ${this.clients.size})`);

    this.send(ws, {
      type: 'hello',
      serverVersion: this.serverVersion,
      modules: this.useCases.listModules(),
      states: this.useCases.getAllStates(),
      telemetry: this.useCases.getTelemetry(),
    });

    ws.on('message', async (raw) => {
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
      console.log(`[Client] Tablet desconectada (activos: ${this.clients.size})`);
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
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcast(msg: ServerToClientMessage): void {
    const raw = JSON.stringify(msg);
    for (const client of this.clients) {
      if (client.readyState === client.OPEN) {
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
