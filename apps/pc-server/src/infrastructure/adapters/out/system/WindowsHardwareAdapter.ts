import os from 'os';
import { execFile } from 'child_process';
import type { DiskInfo, HardwareMetrics, PcSpecs } from '@artag/contracts';
import type {
  FpsSnapshot,
  HardwareMonitorPort,
} from '../../../../domain/ports/out/HardwareMonitorPort.js';

function execQuiet(cmd: string, args: string[], timeout = 5000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err) resolve('');
      else resolve(stdout.trim());
    });
  });
}

function getLocalIp(): string {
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

export class WindowsHardwareAdapter implements HardwareMonitorPort {
  private prevCpus = os.cpus();
  private cpuPercent = 0;
  private readonly cpuTimer: ReturnType<typeof setInterval>;
  private cachedSpecs: PcSpecs | null = null;
  private cachedDisks: DiskInfo[] = [];
  private lastDiskCheck = 0;

  constructor() {
    this.cpuTimer = setInterval(() => this.sampleCpu(), 2000);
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

  async getSpecs(): Promise<PcSpecs> {
    if (this.cachedSpecs) {
      return { ...this.cachedSpecs, ip: getLocalIp() };
    }

    const cpus = os.cpus();
    const cpuModel = (cpus[0]?.model || 'CPU').replace(/\s+/g, ' ').trim();
    const ramTotalGb = Number((os.totalmem() / 1073741824).toFixed(1));

    let gpuModel = 'GPU Integrada';
    let gpuVramTotalMb = 0;

    // Try NVIDIA first
    const nvOut = await execQuiet('nvidia-smi', [
      '--query-gpu=name,memory.total',
      '--format=csv,noheader,nounits',
    ]);
    if (nvOut) {
      const [name, vram] = nvOut.split('\n')[0].split(',').map((s) => s.trim());
      if (name) gpuModel = name;
      if (vram) gpuVramTotalMb = Number(vram) || 0;
    } else {
      // Fallback to Windows WMI VideoController (works on AMD/Intel PCs too)
      const wmiGpu = await execQuiet('powershell.exe', [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        `(Get-CimInstance Win32_VideoController | Sort-Object AdapterRAM -Descending | Select-Object -First 1).Name`,
      ]);
      if (wmiGpu) gpuModel = wmiGpu;
    }

    this.cachedSpecs = {
      hostname: os.hostname(),
      osVersion: `Windows ${os.release()}`,
      cpuModel,
      cpuCores: cpus.length,
      gpuModel,
      gpuVramTotalMb,
      ramTotalGb,
      ip: getLocalIp(),
    };

    return this.cachedSpecs;
  }

  private async queryNvidia(): Promise<{
    gpuTempC: number | null;
    gpuPercent: number | null;
    gpuVramUsedMb: number | null;
    gpuVramTotalMb: number | null;
    gpuPowerW: number | null;
  }> {
    const out = await execQuiet('nvidia-smi', [
      '--query-gpu=temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw',
      '--format=csv,noheader,nounits',
    ]);
    if (!out) {
      return {
        gpuTempC: null,
        gpuPercent: null,
        gpuVramUsedMb: null,
        gpuVramTotalMb: null,
        gpuPowerW: null,
      };
    }

    const parts = out.split('\n')[0].split(',').map((s) => s.trim());
    const parseNum = (s?: string) => {
      if (!s || s === '[N/A]') return null;
      const n = Number(s);
      return Number.isFinite(n) ? Math.round(n) : null;
    };

    return {
      gpuTempC: parseNum(parts[0]),
      gpuPercent: parseNum(parts[1]),
      gpuVramUsedMb: parseNum(parts[2]),
      gpuVramTotalMb: parseNum(parts[3]),
      gpuPowerW: parseNum(parts[4]),
    };
  }

  private async queryCpuTemp(): Promise<number | null> {
    const out = await execQuiet('powershell.exe', [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      `$t = (Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction SilentlyContinue | Select-Object -First 1).Temperature; if ($t) { [math]::Round($t - 273.15) }`,
    ]);
    const val = Number(out);
    if (!out || !Number.isFinite(val) || val < 10 || val > 120) return null;
    return val;
  }

  private async queryDisks(): Promise<DiskInfo[]> {
    const now = Date.now();
    if (this.cachedDisks.length > 0 && now - this.lastDiskCheck < 30_000) {
      return this.cachedDisks;
    }
    this.lastDiskCheck = now;

    const out = await execQuiet('powershell.exe', [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      `Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID, VolumeName, FreeSpace, Size | ConvertTo-Json -Compress`,
    ]);
    if (!out) return this.cachedDisks;

    try {
      const parsed = JSON.parse(out) as
        | { DeviceID: string; VolumeName: string; FreeSpace: number; Size: number }
        | Array<{ DeviceID: string; VolumeName: string; FreeSpace: number; Size: number }>;
      const list = Array.isArray(parsed) ? parsed : [parsed];
      this.cachedDisks = list
        .filter((d) => d.Size > 0)
        .map((d) => {
          const totalGb = Number((d.Size / 1073741824).toFixed(1));
          const freeGb = Number((d.FreeSpace / 1073741824).toFixed(1));
          const usedGb = Number((totalGb - freeGb).toFixed(1));
          const usedPercent = Math.round((usedGb / totalGb) * 100);
          return {
            drive: d.DeviceID,
            label: d.VolumeName || 'Disco Local',
            usedGb,
            freeGb,
            totalGb,
            usedPercent,
          };
        });
    } catch {
      // keep previous cache
    }

    return this.cachedDisks;
  }

  async getMetrics(): Promise<HardwareMetrics> {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;

    const [gpu, cpuTempC, disks] = await Promise.all([
      this.queryNvidia(),
      this.queryCpuTemp(),
      this.queryDisks(),
    ]);

    return {
      cpuPercent: this.cpuPercent,
      cpuTempC,
      ramUsedGb: Number((usedMem / 1073741824).toFixed(1)),
      ramTotalGb: Number((totalMem / 1073741824).toFixed(1)),
      ramPercent: Math.round((usedMem / totalMem) * 100),
      gpuPercent: gpu.gpuPercent,
      gpuTempC: gpu.gpuTempC,
      gpuVramUsedMb: gpu.gpuVramUsedMb,
      gpuVramTotalMb: gpu.gpuVramTotalMb,
      gpuPowerW: gpu.gpuPowerW,
      disks,
      uptimeMin: Math.floor(os.uptime() / 60),
    };
  }

  async getFpsSnapshot(): Promise<FpsSnapshot> {
    // Extensible hook for Intel PresentMon / RTSS adapter
    return { fps: null, frametimeMs: null, available: false };
  }

  dispose(): void {
    clearInterval(this.cpuTimer);
  }
}
