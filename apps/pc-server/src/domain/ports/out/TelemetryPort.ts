import type { SystemTelemetry } from '@artag/contracts';

export interface TelemetryPort {
  getSnapshot(bridgeConnected: boolean): SystemTelemetry;
  dispose(): void;
}
