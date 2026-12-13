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

export class WebSocketDeckClient implements DeckClientPort {
  private ws: WebSocket | null = null;
  private host = '';
  private status: ConnectionStatus = 'disconnected';
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reqCounter = 0;
  private shouldReconnect = true;

  private readonly pending = new Map<string, PendingCall>();
  private readonly msgListeners = new Set<(msg: ServerToClientMessage) => void>();
  private readonly statusListeners = new Set<(status: ConnectionStatus) => void>();

  connect(host: string): void {
    this.host = host.trim().replace(/^https?:\/\//, '').replace(/^wss?:\/\//, '').replace(/\/+$/, '');
    this.shouldReconnect = true;
    this.openSocket();
  }

  disconnect(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
    this.ws = null;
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

  private openSocket(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    if (!this.host) {
      this.setStatus('disconnected');
      return;
    }

    this.setStatus('connecting');
    const url = `ws://${this.host}/ws/client`;

    try {
      this.ws = new WebSocket(url);
    } catch {
      this.setStatus('disconnected');
      this.scheduleReconnect();
      return;
    }

    const socket = this.ws;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.setStatus('connected');
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ServerToClientMessage;
        this.resolvePending(msg);
        for (const listener of this.msgListeners) {
          listener(msg);
        }
      } catch {
        // ignore
      }
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.setStatus('disconnected');
      this.failAllPending('Conexión perdida con el PC');
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    };

    socket.onerror = () => {
      try {
        socket.close();
      } catch {
        // ignore
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (this.shouldReconnect) this.openSocket();
    }, 2500);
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
