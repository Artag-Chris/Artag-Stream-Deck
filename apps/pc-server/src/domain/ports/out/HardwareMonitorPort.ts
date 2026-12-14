import type { HardwareMetrics, PcSpecs } from '@artag/contracts';

export interface FpsSnapshot {
  fps: number | null;
  frametimeMs: number | null;
  available: boolean;
}

export interface HardwareMonitorPort {
  getSpecs(): Promise<PcSpecs>;
  getMetrics(): Promise<HardwareMetrics>;
  getFpsSnapshot(): Promise<FpsSnapshot>;
  dispose(): void;
}
