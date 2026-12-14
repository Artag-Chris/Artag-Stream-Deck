import type { ActionResult, ServerToClientMessage } from '@artag/contracts';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface DeckClientPort {
  connect(address: string, token?: string): void;
  reconnectNow(): void;
  disconnect(): void;
  getStatus(): ConnectionStatus;
  openModule(moduleId: string): Promise<{ result: ActionResult; state?: unknown }>;
  executeAction(
    moduleId: string,
    action: string,
    payload?: Record<string, unknown>
  ): Promise<ActionResult>;
  onMessage(listener: (msg: ServerToClientMessage) => void): () => void;
  onStatusChange(listener: (status: ConnectionStatus) => void): () => void;
}
