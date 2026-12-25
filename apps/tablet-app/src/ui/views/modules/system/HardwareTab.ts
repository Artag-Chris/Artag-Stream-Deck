import type { AppStore } from '../../../../application/AppStore';
import { buildSparkline, escapeHtml, formatUptime, tempClass } from './systemUtils';

export function renderStatusPane(): string {
  return `
    <div class="sys-pane" id="sysPaneStatus">
      <div class="sys-status-layout">
        <div class="specs-card" id="sysSpecsCard"></div>
        <div class="hw-grid" id="sysHwGrid"></div>
        <div class="disks-card" id="sysDisksCard"></div>
      </div>
    </div>
  `;
}

export function renderHudPane(): string {
  return `
    <div class="sys-pane" id="sysPaneHud">
      <div class="hud-layout">
        <div class="hud-banner" id="hudBanner">
          <span class="hud-dot"></span>
          <span id="hudGameTitle">Sin juego activo en Steam o RecompLauncher</span>
        </div>

        <div class="hud-kpi-grid">
          <div class="hud-kpi fps-kpi">
            <span class="kpi-label">FPS</span>
            <span class="kpi-big" id="hudFpsVal">--</span>
            <span class="kpi-sub" id="hudFpsSub">PresentMon opcional</span>
          </div>
          <div class="hud-kpi">
            <span class="kpi-label">GPU TEMP / USO</span>
            <span class="kpi-big" id="hudGpuTemp">--°C</span>
            <span class="kpi-sub" id="hudGpuSub">Uso --% • VRAM --</span>
          </div>
          <div class="hud-kpi">
            <span class="kpi-label">CPU TEMP / USO</span>
            <span class="kpi-big" id="hudCpuTemp">--°C</span>
            <span class="kpi-sub" id="hudCpuSub">Uso --%</span>
          </div>
          <div class="hud-kpi">
            <span class="kpi-label">MEMORIA RAM</span>
            <span class="kpi-big" id="hudRamPct">--%</span>
            <span class="kpi-sub" id="hudRamSub">-- / -- GB</span>
          </div>
        </div>

        <div class="hud-charts-row">
          <div class="hud-chart-card">
            <div class="chart-head"><span>Historial GPU %</span><strong id="hudChartGpu">--%</strong></div>
            <div class="chart-svg" id="hudGpuSpark"></div>
          </div>
          <div class="hud-chart-card">
            <div class="chart-head"><span>Historial CPU %</span><strong id="hudChartCpu">--%</strong></div>
            <div class="chart-svg" id="hudCpuSpark"></div>
          </div>
        </div>
      </div>
    </div>
  `;
}

export class HardwareTab {
  update(root: HTMLElement, store: AppStore): void {
    const { specs, metrics, gamingHud } = store.getSystemState();

    const specsCard = root.querySelector<HTMLElement>('#sysSpecsCard');
    if (specsCard) {
      specsCard.innerHTML = `
        <div class="spec-item"><span>Equipo</span><strong>${escapeHtml(specs.hostname)}</strong></div>
        <div class="spec-item"><span>Procesador</span><strong>${escapeHtml(specs.cpuModel)}</strong></div>
        <div class="spec-item"><span>Gráfica</span><strong>${escapeHtml(specs.gpuModel)}${specs.gpuVramTotalMb ? ` (${Math.round(specs.gpuVramTotalMb / 1024)} GB)` : ''}</strong></div>
        <div class="spec-item"><span>RAM / Uptime</span><strong>${specs.ramTotalGb} GB • ${formatUptime(metrics.uptimeMin)}</strong></div>
      `;
    }

    const hwGrid = root.querySelector<HTMLElement>('#sysHwGrid');
    if (hwGrid) {
      const gpuTempTxt = metrics.gpuTempC != null ? `${metrics.gpuTempC}°C` : 'N/D';
      const cpuTempTxt = metrics.cpuTempC != null ? `${metrics.cpuTempC}°C` : 'N/D';
      const vramTxt =
        metrics.gpuVramUsedMb != null && metrics.gpuVramTotalMb != null
          ? `${metrics.gpuVramUsedMb} / ${metrics.gpuVramTotalMb} MiB`
          : 'Sin sensor';
      const powerTxt = metrics.gpuPowerW != null ? ` • ${metrics.gpuPowerW} W` : '';

      hwGrid.innerHTML = `
        <div class="hw-box">
          <div class="hw-top"><span>CPU</span><strong class="temp-val ${tempClass(metrics.cpuTempC)}">${cpuTempTxt}</strong></div>
          <div class="hw-big">${metrics.cpuPercent}%</div>
          <div class="hw-bar"><div class="hw-fill cpu" style="width:${metrics.cpuPercent}%"></div></div>
        </div>
        <div class="hw-box">
          <div class="hw-top"><span>GPU</span><strong class="temp-val ${tempClass(metrics.gpuTempC)}">${gpuTempTxt}</strong></div>
          <div class="hw-big">${metrics.gpuPercent != null ? `${metrics.gpuPercent}%` : 'N/D'}</div>
          <div class="hw-bar"><div class="hw-fill gpu" style="width:${metrics.gpuPercent ?? 0}%"></div></div>
          <div class="hw-sub">${vramTxt}${powerTxt}</div>
        </div>
        <div class="hw-box">
          <div class="hw-top"><span>RAM</span><strong>${metrics.ramUsedGb} / ${metrics.ramTotalGb} GB</strong></div>
          <div class="hw-big">${metrics.ramPercent}%</div>
          <div class="hw-bar"><div class="hw-fill ram" style="width:${metrics.ramPercent}%"></div></div>
        </div>
      `;
    }

    const disksCard = root.querySelector<HTMLElement>('#sysDisksCard');
    if (disksCard) {
      if (metrics.disks.length === 0) {
        disksCard.innerHTML = `<div class="hw-sub">Leyendo unidades de disco...</div>`;
      } else {
        disksCard.innerHTML = metrics.disks
          .map(
            (d) => `
          <div class="disk-row">
            <div class="disk-head">
              <strong>${escapeHtml(d.drive)} ${escapeHtml(d.label)}</strong>
              <span>${d.freeGb} GB libres de ${d.totalGb} GB (${d.usedPercent}%)</span>
            </div>
            <div class="hw-bar"><div class="hw-fill disk" style="width:${d.usedPercent}%"></div></div>
          </div>
        `
          )
          .join('');
      }
    }

    const hudBanner = root.querySelector<HTMLElement>('#hudBanner');
    const hudGameTitle = root.querySelector<HTMLElement>('#hudGameTitle');
    const hudFpsVal = root.querySelector<HTMLElement>('#hudFpsVal');
    const hudFpsSub = root.querySelector<HTMLElement>('#hudFpsSub');
    const hudGpuTemp = root.querySelector<HTMLElement>('#hudGpuTemp');
    const hudGpuSub = root.querySelector<HTMLElement>('#hudGpuSub');
    const hudCpuTemp = root.querySelector<HTMLElement>('#hudCpuTemp');
    const hudCpuSub = root.querySelector<HTMLElement>('#hudCpuSub');
    const hudRamPct = root.querySelector<HTMLElement>('#hudRamPct');
    const hudRamSub = root.querySelector<HTMLElement>('#hudRamSub');
    const hudChartGpu = root.querySelector<HTMLElement>('#hudChartGpu');
    const hudChartCpu = root.querySelector<HTMLElement>('#hudChartCpu');
    const hudGpuSpark = root.querySelector<HTMLElement>('#hudGpuSpark');
    const hudCpuSpark = root.querySelector<HTMLElement>('#hudCpuSpark');

    if (hudBanner && hudGameTitle) {
      hudBanner.classList.toggle('active-game', Boolean(gamingHud.activeGameName));
      hudGameTitle.textContent = gamingHud.activeGameName
        ? `JUGANDO: ${gamingHud.activeGameName} (${gamingHud.activeSource?.toUpperCase()})`
        : 'Monitor en vivo — Inicia un juego para verlo aquí';
    }

    if (hudFpsVal && hudFpsSub) {
      if (gamingHud.fps != null) {
        hudFpsVal.textContent = String(Math.round(gamingHud.fps));
        hudFpsSub.textContent =
          gamingHud.frametimeMs != null ? `${gamingHud.frametimeMs.toFixed(1)} ms` : 'En vivo';
      } else {
        hudFpsVal.textContent = '--';
        hudFpsSub.textContent = 'Instala PresentMon para FPS';
      }
    }

    if (hudGpuTemp && hudGpuSub) {
      hudGpuTemp.textContent = metrics.gpuTempC != null ? `${metrics.gpuTempC}°C` : 'N/D';
      hudGpuTemp.className = `kpi-big ${tempClass(metrics.gpuTempC)}`;
      const vram = metrics.gpuVramUsedMb != null ? `${metrics.gpuVramUsedMb} MiB` : 'N/D';
      hudGpuSub.textContent = `Uso ${metrics.gpuPercent ?? 0}% • VRAM ${vram}`;
    }

    if (hudCpuTemp && hudCpuSub) {
      hudCpuTemp.textContent = metrics.cpuTempC != null ? `${metrics.cpuTempC}°C` : 'N/D';
      hudCpuTemp.className = `kpi-big ${tempClass(metrics.cpuTempC)}`;
      hudCpuSub.textContent = `Uso ${metrics.cpuPercent}% • ${specs.cpuCores} hilos`;
    }

    if (hudRamPct && hudRamSub) {
      hudRamPct.textContent = `${metrics.ramPercent}%`;
      hudRamSub.textContent = `${metrics.ramUsedGb} / ${metrics.ramTotalGb} GB`;
    }

    if (hudChartGpu) hudChartGpu.textContent = `${metrics.gpuPercent ?? 0}%`;
    if (hudChartCpu) hudChartCpu.textContent = `${metrics.cpuPercent}%`;
    if (hudGpuSpark) {
      hudGpuSpark.innerHTML = buildSparkline(
        gamingHud.history.map((h) => h.gpu),
        '#10b981'
      );
    }
    if (hudCpuSpark) {
      hudCpuSpark.innerHTML = buildSparkline(
        gamingHud.history.map((h) => h.cpu),
        '#38bdf8'
      );
    }
  }
}
