import type {
  ActionResult,
  ClientToServerMessage,
  ServerToClientMessage,
} from '@artag/contracts';
import type { ConnectionStatus, DeckClientPort } from '../domain/DeckClientPort';

interface PendingCall {
  resolve: (value: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

const CONNECT_TIMEOUT_MS = 4000;
const HEARTBEAT_INTERVAL_MS = 5000;
const HEARTBEAT_STALE_MS = 11000;
const RECONNECT_DELAY_MS = 2500;

export class WebSocketDeckClient implements DeckClientPort {
  private ws: WebSocket | null = null;
  private wsUrl = '';
  private wsToken = '';
  private status: ConnectionStatus = 'disconnected';
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastActivityTs = 0;
  private reqCounter = 0;
  private shouldReconnect = true;

  private readonly pending = new Map<string, PendingCall>();
  private readonly msgListeners = new Set<(msg: ServerToClientMessage) => void>();
  private readonly statusListeners = new Set<(status: ConnectionStatus) => void>();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (this.shouldReconnect && this.status !== 'connected') {
          this.reconnectNow();
        }
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.shouldReconnect && this.status !== 'connected') {
          this.reconnectNow();
        }
      });
    }
  }

  private buildWsUrl(address: string, token?: string): string {
    const raw = address.trim().replace(/\/+$/, '');
    if (!raw) return '';

    let protocol = 'ws://';
    let hostPart = raw;

    if (/^wss:\/\//i.test(raw)) {
      protocol = 'wss://';
      hostPart = raw.replace(/^wss:\/\//i, '');
    } else if (/^https:\/\//i.test(raw)) {
      protocol = 'wss://';
      hostPart = raw.replace(/^https:\/\//i, '');
    } else if (/^ws:\/\//i.test(raw)) {
      protocol = 'ws://';
      hostPart = raw.replace(/^ws:\/\//i, '');
    } else if (/^http:\/\//i.test(raw)) {
      protocol = 'ws://';
      hostPart = raw.replace(/^http:\/\//i, '');
    } else {
      const isIpOrLocal =
        /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(raw) ||
        /^localhost(:\d+)?$/i.test(raw) ||
        raw.includes(':');
      protocol = isIpOrLocal ? 'ws://' : 'wss://';
    }

    // Si es una IP pura o localhost sin puerto (ej: 100.71.105.6), agregar :3030 automáticamente
    if (/^((\d{1,3}\.){3}\d{1,3}|localhost)$/i.test(hostPart)) {
      hostPart = `${hostPart}:3030`;
    }

    const base = hostPart.endsWith('/ws/client')
      ? `${protocol}${hostPart}`
      : `${protocol}${hostPart}/ws/client`;

    return base;
  }

  connect(address: string, token?: string): void {
    this.wsUrl = this.buildWsUrl(address, token);
    this.wsToken = (token || '').trim();
    this.shouldReconnect = true;
    this.openSocket();
  }

  reconnectNow(): void {
    if (!this.wsUrl) return;
    this.shouldReconnect = true;
    this.openSocket();
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.clearTimers();
    this.closeCurrentSocket();
    this.setStatus('disconnected');
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  async openModule(moduleId: string): Promise<{ result: ActionResult; state?: unknown }> {
    const requestId = `req_${Date.now()}_${++this.reqCounter}`;
    const res = await this.sendAndWait<{ result: ActionResult; state?: unknown }>(
      requestId,
      { type: 'module:open', requestId, moduleId },
      6000
    );
    return res ?? { result: { ok: false, error: 'Sin respuesta del PC' } };
  }

  async executeAction(
    moduleId: string,
    action: string,
    payload?: Record<string, unknown>
  ): Promise<ActionResult> {
    const requestId = `req_${Date.now()}_${++this.reqCounter}`;
    const res = await this.sendAndWait<ActionResult>(
      requestId,
      { type: 'module:action', requestId, moduleId, action, payload },
      8000
    );
    return res ?? { ok: false, error: 'Sin respuesta del PC' };
  }

  onMessage(listener: (msg: ServerToClientMessage) => void): () => void {
    this.msgListeners.add(listener);
    return () => this.msgListeners.delete(listener);
  }

  onStatusChange(listener: (status: ConnectionStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private closeCurrentSocket(): void {
    if (!this.ws) return;
    try {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
    } catch {
      // ignore
    }
    this.ws = null;
  }

  private startHeartbeat(socket: WebSocket): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.lastActivityTs = Date.now();

    this.heartbeatTimer = setInterval(() => {
      if (this.ws !== socket || socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (Date.now() - this.lastActivityTs > HEARTBEAT_STALE_MS) {
        // Stale / zombie connection (e.g. PC rebooted) — force reconnect
        this.handleDrop(socket);
        return;
      }
      try {
        socket.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies ClientToServerMessage));
      } catch {
        this.handleDrop(socket);
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private handleDrop(socket: WebSocket): void {
    if (this.ws !== socket) return;
    this.clearTimers();
    this.closeCurrentSocket();
    this.setStatus('disconnected');
    this.failAllPending('Conexión perdida con el PC');
    if (this.shouldReconnect) {
      this.scheduleReconnect();
    }
  }

  private openSocket(): void {
    this.clearTimers();
    this.closeCurrentSocket();

    if (!this.wsUrl) {
      this.setStatus('disconnected');
      return;
    }

    this.setStatus('connecting');

    let socket: WebSocket;
    try {
      const protocols = this.wsToken
        ? ['artag-deck', `artag.token.${encodeURIComponent(this.wsToken)}`]
        : undefined;
      socket = protocols ? new WebSocket(this.wsUrl, protocols) : new WebSocket(this.wsUrl);
      this.ws = socket;
    } catch {
      this.setStatus('disconnected');
      this.scheduleReconnect();
      return;
    }

    // Abort hung CONNECTING attempts quickly (e.g. while remote PC is rebooting)
    this.connectTimer = setTimeout(() => {
      if (this.ws === socket && socket.readyState !== WebSocket.OPEN) {
        this.handleDrop(socket);
      }
    }, CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      if (this.ws !== socket) return;
      if (this.connectTimer) {
        clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      this.lastActivityTs = Date.now();
      this.setStatus('connected');
      this.startHeartbeat(socket);
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      this.lastActivityTs = Date.now();
      try {
        const msg = JSON.parse(String(event.data)) as ServerToClientMessage;
        if (msg.type === 'pong') return;
        this.resolvePending(msg);
        for (const listener of this.msgListeners) {
          listener(msg);
        }
      } catch {
        // ignore
      }
    };

    socket.onclose = () => this.handleDrop(socket);
    socket.onerror = () => this.handleDrop(socket);
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (this.shouldReconnect) this.openSocket();
    }, RECONNECT_DELAY_MS);
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.statusListeners) {
      listener(status);
    }
  }

  private sendAndWait<T>(
    requestId: string,
    msg: ClientToServerMessage,
    timeoutMs: number
  ): Promise<T | null> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve(null);
    }

    return new Promise<T | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve(null);
      }, timeoutMs);

      this.pending.set(requestId, {
        resolve: (val) => resolve(val as T),
        timer,
      });

      this.ws!.send(JSON.stringify(msg));
    });
  }

  private resolvePending(msg: ServerToClientMessage): void {
    if (msg.type === 'module:opened') {
      const p = this.pending.get(msg.requestId);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(msg.requestId);
        p.resolve({ result: msg.result, state: msg.state });
      }
    } else if (msg.type === 'action:result') {
      const p = this.pending.get(msg.requestId);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(msg.requestId);
        p.resolve(msg.result);
      }
    }
  }

  private failAllPending(reason: string): void {
    for (const [id, call] of this.pending.entries()) {
      clearTimeout(call.timer);
      call.resolve({ ok: false, error: reason });
      this.pending.delete(id);
    }
  }
}
