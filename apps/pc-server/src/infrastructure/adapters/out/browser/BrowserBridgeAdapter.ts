import type { WebSocket } from 'ws';
import type { BridgeToServerMessage, ServerToBridgeMessage } from '@artag/contracts';
import type {
  BridgeConnectionHandler,
  BridgeEventHandler,
  BrowserBridgePort,
} from '../../../../domain/ports/out/BrowserBridgePort.js';

interface PendingRequest {
  resolve: (value: { ok: boolean; data?: unknown; error?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class BrowserBridgeAdapter implements BrowserBridgePort {
  private socket: WebSocket | null = null;
  private reqCounter = 0;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly eventHandlers = new Map<string, Set<BridgeEventHandler>>();
  private readonly connectionHandlers = new Set<BridgeConnectionHandler>();

  attachSocket(ws: WebSocket): void {
    if (this.socket && this.socket !== ws && this.socket.readyState === this.socket.OPEN) {
      this.socket.close(1000, 'Replaced by new bridge connection');
    }

    this.socket = ws;
    this.notifyConnection(true);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8')) as BridgeToServerMessage;
        this.handleBridgeMessage(msg);
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => {
      if (this.socket === ws) {
        this.socket = null;
        this.rejectAllPending('Extensión de navegador desconectada');
        this.notifyConnection(false);
      }
    });

    ws.on('error', () => {
      if (this.socket === ws) {
        this.socket = null;
        this.rejectAllPending('Error de conexión con extensión de navegador');
        this.notifyConnection(false);
      }
    });
  }

  isConnected(): boolean {
    return this.socket !== null && this.socket.readyState === this.socket.OPEN;
  }

  async sendCommand<T = unknown>(
    target: string,
    command: string,
    payload?: Record<string, unknown>,
    timeoutMs = 5000
  ): Promise<{ ok: boolean; data?: T; error?: string }> {
    if (!this.isConnected() || !this.socket) {
      return { ok: false, error: 'Extensión del navegador no conectada' };
    }

    const requestId = `br_${Date.now()}_${++this.reqCounter}`;
    const msg: ServerToBridgeMessage = {
      type: 'bridge:command',
      requestId,
      target,
      command,
      payload,
    };

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve({ ok: false, error: `Tiempo agotado ejecutando ${target}:${command}` });
      }, timeoutMs);

      this.pending.set(requestId, {
        resolve: (val) => resolve(val as { ok: boolean; data?: T; error?: string }),
        timer,
      });

      this.socket!.send(JSON.stringify(msg));
    });
  }

  onEvent(channel: string, handler: BridgeEventHandler): () => void {
    let set = this.eventHandlers.get(channel);
    if (!set) {
      set = new Set();
      this.eventHandlers.set(channel, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  onConnectionChange(handler: BridgeConnectionHandler): () => void {
    this.connectionHandlers.add(handler);
    return () => {
      this.connectionHandlers.delete(handler);
    };
  }

  private handleBridgeMessage(msg: BridgeToServerMessage): void {
    if (msg.type === 'bridge:response') {
      const req = this.pending.get(msg.requestId);
      if (req) {
        clearTimeout(req.timer);
        this.pending.delete(msg.requestId);
        req.resolve({ ok: msg.ok, data: msg.data, error: msg.error });
      }
      return;
    }

    if (msg.type === 'bridge:event') {
      const handlers = this.eventHandlers.get(msg.channel);
      if (handlers) {
        for (const handler of handlers) {
          handler(msg.event, msg.payload);
        }
      }
    }
  }

  private notifyConnection(connected: boolean): void {
    for (const handler of this.connectionHandlers) {
      handler(connected);
    }
  }

  private rejectAllPending(reason: string): void {
    for (const [id, req] of this.pending.entries()) {
      clearTimeout(req.timer);
      req.resolve({ ok: false, error: reason });
      this.pending.delete(id);
    }
  }
}
