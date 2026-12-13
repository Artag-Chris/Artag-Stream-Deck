export type BridgeEventHandler = (event: string, payload: unknown) => void;
export type BridgeConnectionHandler = (connected: boolean) => void;

export interface BrowserBridgePort {
  isConnected(): boolean;
  sendCommand<T = unknown>(
    target: string,
    command: string,
    payload?: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<{ ok: boolean; data?: T; error?: string }>;
  onEvent(channel: string, handler: BridgeEventHandler): () => void;
  onConnectionChange(handler: BridgeConnectionHandler): () => void;
}
