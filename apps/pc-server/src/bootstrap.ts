import path from 'path';
import { DeckOrchestratorService } from './application/services/DeckOrchestratorService.js';
import { YouTubeModule } from './application/modules/youtube/YouTubeModule.js';
import { SteamModule } from './application/modules/steam/SteamModule.js';
import { RecompModule } from './application/modules/recomp/RecompModule.js';
import { WindowsNativeAdapter } from './infrastructure/adapters/out/windows/WindowsNativeAdapter.js';
import { BrowserBridgeAdapter } from './infrastructure/adapters/out/browser/BrowserBridgeAdapter.js';
import { YouTubeSearchAdapter } from './infrastructure/adapters/out/youtube/YouTubeSearchAdapter.js';
import { LocalSteamAdapter } from './infrastructure/adapters/out/steam/LocalSteamAdapter.js';
import { LocalRecompAdapter } from './infrastructure/adapters/out/recomp/LocalRecompAdapter.js';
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
  const telemetry = new NodeTelemetryAdapter();

  const steamModule = new SteamModule(windowControl, steamLibrary);
  const recompModule = new RecompModule(windowControl, recompAdapter);

  // Pluggable Modules (Application)
  const modules = [
    new YouTubeModule(windowControl, browserBridge, youtubeSearch),
    steamModule,
    recompModule,
    // Próximos módulos (Spotify, OBS, Discord, Sistema, IA...) se registran aquí
  ];

  // Application Orchestrator
  const orchestrator = new DeckOrchestratorService(modules, telemetry, browserBridge);

  // Inbound Adapter (WebSocket + HTTP)
  const gateway = new WebSocketGateway(orchestrator, browserBridge, '2.0.0');

  return {
    async start(port: number) {
      await gateway.start(port);
    },
    stop() {
      gateway.stop();
      steamModule.dispose();
      recompModule.dispose();
      windowControl.dispose();
      telemetry.dispose();
    },
    getLocalIp() {
      return telemetry.getSnapshot(browserBridge.isConnected()).ip;
    },
  };
}
