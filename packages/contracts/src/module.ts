export interface ModuleDescriptor {
  id: string;
  name: string;
  subtitle: string;
  icon: string;
  accentColor: string;
  category: 'media' | 'productivity' | 'system' | 'ai' | 'streaming' | 'custom';
  capabilities: string[];
  available: boolean;
}

export interface ActionResult<TData = unknown> {
  ok: boolean;
  message?: string;
  error?: string;
  data?: TData;
}

export interface SystemTelemetry {
  cpu: number;
  ramPercent: number;
  ramUsedGb: string;
  ramTotalGb: string;
  hostname: string;
  ip: string;
  uptimeMin: number;
  bridgeConnected: boolean;
}
