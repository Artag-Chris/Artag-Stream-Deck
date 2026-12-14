import path from 'path';
import type { DeckModulePort } from './domain/ports/out/DeckModulePort.js';
import { DeckOrchestratorService } from './application/services/DeckOrchestratorService.js';
import { YouTubeModule } from './application/modules/youtube/YouTubeModule.js';
import { SteamModule } from './application/modules/steam/SteamModule.js';
import { RecompModule } from './application/modules/recomp/RecompModule.js';
import { SystemModule } from './application/modules/system/SystemModule.js';
import { AntigravityModule } from './application/modules/antigravity/AntigravityModule.js';
import { WindowsNativeAdapter } from './infrastructure/adapters/out/windows/WindowsNativeAdapter.js';
import { BrowserBridgeAdapter } from './infrastructure/adapters/out/browser/BrowserBridgeAdapter.js';
import { YouTubeSearchAdapter } from './infrastructure/adapters/out/youtube/YouTubeSearchAdapter.js';
import { LocalSteamAdapter } from './infrastructure/adapters/out/steam/LocalSteamAdapter.js';
import { LocalRecompAdapter } from './infrastructure/adapters/out/recomp/LocalRecompAdapter.js';
import { WindowsSystemAdapter } from './infrastructure/adapters/out/system/WindowsSystemAdapter.js';
import { WindowsHardwareAdapter } from './infrastructure/adapters/out/system/WindowsHardwareAdapter.js';
import { LocalAntigravityAdapter } from './infrastructure/adapters/out/antigravity/LocalAntigravityAdapter.js';
import { NodeTelemetryAdapter } from './infrastructure/adapters/out/telemetry/NodeTelemetryAdapter.js';
import { WebSocketGateway } from './infrastructure/adapters/in/ws/WebSocketGateway.js';

export interface ServerApp {
  start(port: number): Promise<void>;
  stop(): void;
  getLocalIp(): string;
}

export function createServerApp(): ServerApp {
  // Outbound adapters (Infrastructure)
  const defaultCometPath = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'Perplexity', 'Comet', 'Application', 'comet.exe')
    : undefined;
  const preferredBrowser = process.env.ARTAG_BROWSER_PATH || defaultCometPath;

  const windowControl = new WindowsNativeAdapter(preferredBrowser);
  const browserBridge = new BrowserBridgeAdapter();
  const youtubeSearch = new YouTubeSearchAdapter();
  const steamLibrary = new LocalSteamAdapter(process.env.ARTAG_STEAM_DIR);
  const recompAdapter = new LocalRecompAdapter(
    process.env.ARTAG_RECOMP_EXE,
    process.env.ARTAG_RECOMP_DATA
  );
  const systemControl = new WindowsSystemAdapter();
  const hardwareMonitor = new WindowsHardwareAdapter();
  const antigravityAdapter = new LocalAntigravityAdapter();
  const telemetry = new NodeTelemetryAdapter();

  // Pluggable Modules — auto-detected per PC
  const modules: DeckModulePort[] = [
    new YouTubeModule(windowControl, browserBridge, youtubeSearch),
  ];

  let steamModule: SteamModule | null = null;
  if (steamLibrary.isInstalled()) {
    steamModule = new SteamModule(windowControl, steamLibrary);
    modules.push(steamModule);
  }

  let recompModule: RecompModule | null = null;
  if (recompAdapter.isInstalled()) {
    recompModule = new RecompModule(windowControl, recompAdapter);
    modules.push(recompModule);
  }

  const systemModule = new SystemModule(
    systemControl,
    hardwareMonitor,
    browserBridge,
    () => {
      const steamRunning = steamModule?.getState().runningGames[0];
      if (steamRunning) return { name: steamRunning.name, source: 'steam' };
      const recompRunning = recompModule?.getState().runningGames[0];
      if (recompRunning) return { name: recompRunning.name, source: 'recomp' };
      return null;
    },
    true,
    windowControl
  );
  modules.push(systemModule);

  const antigravityModule = new AntigravityModule(windowControl, antigravityAdapter);
  modules.push(antigravityModule);

  // Application Orchestrator
  const orchestrator = new DeckOrchestratorService(modules, telemetry, browserBridge);

  // Inbound Adapter (WebSocket + HTTP)
  const gateway = new WebSocketGateway(orchestrator, browserBridge, '2.1.0');

  return {
    async start(port: number) {
      await gateway.start(port);
    },
    stop() {
      gateway.stop();
      steamModule?.dispose();
      recompModule?.dispose();
      systemModule.dispose();
      antigravityModule.dispose();
      windowControl.dispose();
      telemetry.dispose();
    },
    getLocalIp() {
      return telemetry.getSnapshot(browserBridge.isConnected()).ip;
    },
  };
}
