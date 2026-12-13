import os from 'os';
import type { SystemTelemetry } from '@artag/contracts';
import type { TelemetryPort } from '../../../../domain/ports/out/TelemetryPort.js';

export class NodeTelemetryAdapter implements TelemetryPort {
  private prevCpus = os.cpus();
  private cpuPercent = 0;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor() {
    this.timer = setInterval(() => this.sampleCpu(), 2000);
  }

  private sampleCpu(): void {
    const cpus = os.cpus();
    let idleDiff = 0;
    let totalDiff = 0;
    for (let i = 0; i < cpus.length; i++) {
      const prev = this.prevCpus[i].times;
      const curr = cpus[i].times;
      const prevTotal = prev.user + prev.nice + prev.sys + prev.idle + prev.irq;
      const currTotal = curr.user + curr.nice + curr.sys + curr.idle + curr.irq;
      idleDiff += curr.idle - prev.idle;
      totalDiff += currTotal - prevTotal;
    }
    this.prevCpus = cpus;
    if (totalDiff > 0) {
      this.cpuPercent = Math.round(((totalDiff - idleDiff) / totalDiff) * 100);
    }
  }

  private getLocalIp(): string {
    const ifaces = os.networkInterfaces();
    for (const list of Object.values(ifaces)) {
      for (const iface of list ?? []) {
        if (iface.family === 'IPv4' && !iface.internal && iface.address.startsWith('192.168.')) {
          return iface.address;
        }
      }
    }
    for (const list of Object.values(ifaces)) {
      for (const iface of list ?? []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          return iface.address;
        }
      }
    }
    return '127.0.0.1';
  }

  getSnapshot(bridgeConnected: boolean): SystemTelemetry {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    return {
      cpu: this.cpuPercent,
      ramPercent: Math.round((usedMem / totalMem) * 100),
      ramUsedGb: (usedMem / 1073741824).toFixed(1),
      ramTotalGb: (totalMem / 1073741824).toFixed(1),
      hostname: os.hostname(),
      ip: this.getLocalIp(),
      uptimeMin: Math.floor(os.uptime() / 60),
      bridgeConnected,
    };
  }

  dispose(): void {
    clearInterval(this.timer);
  }
}
