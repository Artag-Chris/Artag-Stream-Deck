import path from 'path';
import { DeckOrchestratorService } from './application/services/DeckOrchestratorService.js';
import { YouTubeModule } from './application/modules/youtube/YouTubeModule.js';
import { WindowsNativeAdapter } from './infrastructure/adapters/out/windows/WindowsNativeAdapter.js';
import { BrowserBridgeAdapter } from './infrastructure/adapters/out/browser/BrowserBridgeAdapter.js';
import { YouTubeSearchAdapter } from './infrastructure/adapters/out/youtube/YouTubeSearchAdapter.js';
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
  const telemetry = new NodeTelemetryAdapter();

  // Pluggable Modules (Application)
  const modules = [
    new YouTubeModule(windowControl, browserBridge, youtubeSearch),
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
      windowControl.dispose();
      telemetry.dispose();
    },
    getLocalIp() {
      return telemetry.getSnapshot(browserBridge.isConnected()).ip;
    },
  };
}
