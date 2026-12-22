export interface WolRelayPort {
  healthCheck(): Promise<boolean>;
  wake(mac: string): Promise<{ ok: boolean; error?: string }>;
}
