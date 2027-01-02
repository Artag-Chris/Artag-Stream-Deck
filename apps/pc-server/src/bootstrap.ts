import path from 'path';
import type { DeckModulePort } from './domain/ports/out/DeckModulePort.js';
import type { AgentHarnessPort } from './domain/ports/out/AgentHarnessPort.js';
import { DeckOrchestratorService } from './application/services/DeckOrchestratorService.js';
import { YouTubeModule } from './application/modules/youtube/YouTubeModule.js';
import { SteamModule } from './application/modules/steam/SteamModule.js';
import { RecompModule } from './application/modules/recomp/RecompModule.js';
import { PlayniteModule } from './application/modules/playnite/PlayniteModule.js';
import { SystemModule } from './application/modules/system/SystemModule.js';
import { HarnessModule } from './application/modules/agents/HarnessModule.js';
import { CamerasModule } from './application/modules/cameras/CamerasModule.js';
import { MacrosModule } from './application/modules/macros/MacrosModule.js';
import { ObsModule } from './application/modules/obs/ObsModule.js';
import { ShareModule } from './application/modules/share/ShareModule.js';
import { DevicesModule } from './application/modules/devices/DevicesModule.js';
import { PersonalModule } from './application/modules/personal/PersonalModule.js';
import { StandbyModule } from './application/modules/standby/StandbyModule.js';
import { AlertsModule } from './application/modules/alerts/AlertsModule.js';
import { DaVinciModule } from './application/modules/davinci/DaVinciModule.js';
import { VideoFactoryService } from './application/modules/videoFactory/VideoFactoryService.js';
import { WindowsNativeAdapter } from './infrastructure/adapters/out/windows/WindowsNativeAdapter.js';
import { BrowserBridgeAdapter } from './infrastructure/adapters/out/browser/BrowserBridgeAdapter.js';
import { YouTubeSearchAdapter } from './infrastructure/adapters/out/youtube/YouTubeSearchAdapter.js';
import { LocalSteamAdapter } from './infrastructure/adapters/out/steam/LocalSteamAdapter.js';
import { LocalRecompAdapter } from './infrastructure/adapters/out/recomp/LocalRecompAdapter.js';
import { LocalPlayniteAdapter } from './infrastructure/adapters/out/playnite/LocalPlayniteAdapter.js';
import { LocalModsAdapter } from './infrastructure/adapters/out/mods/LocalModsAdapter.js';
import { GameModsService } from './application/services/GameModsService.js';
import { WindowsSystemAdapter } from './infrastructure/adapters/out/system/WindowsSystemAdapter.js';
import { WindowsHardwareAdapter } from './infrastructure/adapters/out/system/WindowsHardwareAdapter.js';
import { WindowsFileSystemAdapter } from './infrastructure/adapters/out/system/WindowsFileSystemAdapter.js';
import { LocalScreenshotAdapter } from './infrastructure/adapters/out/system/LocalScreenshotAdapter.js';
import { LocalRemoteDesktopAdapter } from './infrastructure/adapters/out/system/LocalRemoteDesktopAdapter.js';
import { LocalAntigravityAdapter } from './infrastructure/adapters/out/antigravity/LocalAntigravityAdapter.js';
import { LocalOpenCodeAdapter } from './infrastructure/adapters/out/opencode/LocalOpenCodeAdapter.js';
import { LocalGeminiCliAdapter } from './infrastructure/adapters/out/gemini/LocalGeminiCliAdapter.js';
import { LocalHarnessConfigAdapter } from './infrastructure/adapters/out/agents/LocalHarnessConfigAdapter.js';
import { LocalAgentAnnotationsAdapter } from './infrastructure/adapters/out/agents/LocalAgentAnnotationsAdapter.js';
import { LocalCamerasAdapter } from './infrastructure/adapters/out/cameras/LocalCamerasAdapter.js';
import { LocalRemoteCameraNodesStore } from './infrastructure/adapters/out/cameras/LocalRemoteCameraNodesStore.js';
import { LocalMacrosAdapter } from './infrastructure/adapters/out/macros/LocalMacrosAdapter.js';
import { ObsWebSocketAdapter } from './infrastructure/adapters/out/obs/ObsWebSocketAdapter.js';
import { HttpWsShareHubAdapter } from './infrastructure/adapters/out/share/HttpWsShareHubAdapter.js';
import { WindowsDevicesAdapter } from './infrastructure/adapters/out/devices/WindowsDevicesAdapter.js';
import { LocalDeviceOverridesAdapter } from './infrastructure/adapters/out/devices/LocalDeviceOverridesAdapter.js';
import { LocalDeviceProfilesAdapter } from './infrastructure/adapters/out/devices/LocalDeviceProfilesAdapter.js';
import { CvHarnessClient } from './infrastructure/adapters/out/personal/CvHarnessClient.js';
import { LocalPersonalConfigStore } from './infrastructure/adapters/out/personal/LocalPersonalConfigStore.js';
import { SocialHarnessClient } from './infrastructure/adapters/out/personal/SocialHarnessClient.js';
import { LocalStandbyConfigAdapter } from './infrastructure/adapters/out/standby/LocalStandbyConfigAdapter.js';
import { WallpaperBankService } from './infrastructure/adapters/out/standby/WallpaperBankService.js';
import { LocalAlertsStore } from './infrastructure/adapters/out/alerts/LocalAlertsStore.js';
import { LocalDaVinciAdapter } from './infrastructure/adapters/out/davinci/LocalDaVinciAdapter.js';
import { notifyWindowsLowBattery } from './infrastructure/adapters/out/devices/WindowsBatteryNotifier.js';
import { NodeTelemetryAdapter } from './infrastructure/adapters/out/telemetry/NodeTelemetryAdapter.js';
import { LocalAuthAdapter } from './infrastructure/adapters/out/auth/LocalAuthAdapter.js';
import { WebSocketGateway } from './infrastructure/adapters/in/ws/WebSocketGateway.js';

export interface ServerApp {
  start(port: number): Promise<void>;
  stop(): void;
  getLocalIp(): string;
  getActivePairingCode(): { code: string; expiresAt: number } | null;
  getPairedDeviceCount(): number;
}

export interface ServerAppOptions {
  bootMode?: boolean;
  onHandoffRequest?: () => void;
}

export function createServerApp(options: ServerAppOptions = {}): ServerApp {
  const bootMode = options.bootMode ?? process.env.ARTAG_BOOT_MODE === '1';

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
  const modsService = new GameModsService(new LocalModsAdapter());
  const systemControl = new WindowsSystemAdapter();
  const hardwareMonitor = new WindowsHardwareAdapter();
  const fileSystem = new WindowsFileSystemAdapter();
  const screenshotPort = new LocalScreenshotAdapter();
  const remoteDesktopPort = new LocalRemoteDesktopAdapter();
  const harnessConfig = new LocalHarnessConfigAdapter();
  const agentAnnotations = new LocalAgentAnnotationsAdapter();
  const antigravityAdapter = new LocalAntigravityAdapter(harnessConfig);
  const openCodeAdapter = new LocalOpenCodeAdapter(harnessConfig);
  const geminiCliAdapter = new LocalGeminiCliAdapter();
  const camerasAdapter = new LocalCamerasAdapter();
  const macrosAdapter = new LocalMacrosAdapter();
  const obsAdapter = new ObsWebSocketAdapter();
  const playniteAdapter = new LocalPlayniteAdapter();
  const shareHubAdapter = new HttpWsShareHubAdapter();
  const devicesAdapter = new WindowsDevicesAdapter();
  const telemetry = new NodeTelemetryAdapter();

  // Pluggable Modules — auto-detected per PC (en bootMode / Pre-Login solo se carga SystemModule)
  const modules: DeckModulePort[] = [];
  let steamModule: SteamModule | null = null;
  let recompModule: RecompModule | null = null;
  let agentsModule: HarnessModule | null = null;
  let camerasModule: CamerasModule | null = null;
  let macrosModule: MacrosModule | null = null;
  let obsModule: ObsModule | null = null;
  let shareModule: ShareModule | null = null;
  let devicesModule: DevicesModule | null = null;
  let gatewayRef: WebSocketGateway | null = null;
  const sharedWallpaperBank = new WallpaperBankService();

  if (!bootMode) {
    modules.push(new YouTubeModule(windowControl, browserBridge, youtubeSearch));

    if (steamLibrary.isInstalled()) {
      steamModule = new SteamModule(windowControl, steamLibrary, true, modsService);
      modules.push(steamModule);
    }

    if (recompAdapter.isInstalled()) {
      recompModule = new RecompModule(windowControl, recompAdapter, true, modsService);
      modules.push(recompModule);
    }

    if (playniteAdapter.isInstalled()) {
      modules.push(new PlayniteModule(playniteAdapter, modsService));
    }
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
    windowControl,
    fileSystem,
    screenshotPort,
    remoteDesktopPort,
    () => (gatewayRef ? gatewayRef.getClientCount() > 0 : false)
  );
  modules.push(systemModule);

  if (!bootMode) {
    const enabledAdapters: AgentHarnessPort[] = [antigravityAdapter, openCodeAdapter];
    if (
      process.env.ARTAG_ENABLE_GEMINI_CLI === '1' ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_CLOUD_PROJECT
    ) {
      enabledAdapters.push(geminiCliAdapter);
    }
    agentsModule = new HarnessModule(
      windowControl,
      enabledAdapters,
      harnessConfig,
      agentAnnotations
    );
    modules.push(agentsModule);
    const remoteCamNodesStore = new LocalRemoteCameraNodesStore();
    camerasModule = new CamerasModule(camerasAdapter, windowControl, true, remoteCamNodesStore);
    modules.push(camerasModule);
    macrosModule = new MacrosModule(macrosAdapter);
    modules.push(macrosModule);
    if (obsAdapter.isInstalled()) {
      obsModule = new ObsModule(obsAdapter);
      modules.push(obsModule);
    }
    const davinciAdapter = new LocalDaVinciAdapter();
    if (davinciAdapter.isInstalled()) {
      modules.push(new DaVinciModule(davinciAdapter, new VideoFactoryService()));
    }
    shareModule = new ShareModule(shareHubAdapter);
    modules.push(shareModule);
    devicesModule = new DevicesModule(
      devicesAdapter,
      true,
      () => (gatewayRef ? gatewayRef.getClientCount() > 0 : false),
      new LocalDeviceOverridesAdapter(),
      new LocalDeviceProfilesAdapter(),
      (title, message) => notifyWindowsLowBattery(title, message)
    );
    modules.push(devicesModule);
    const personalStore = new LocalPersonalConfigStore();
    modules.push(
      new PersonalModule(
        new CvHarnessClient(personalStore),
        new SocialHarnessClient(personalStore)
      )
    );
    const standbyModule = new StandbyModule(new LocalStandbyConfigAdapter(), sharedWallpaperBank);
    modules.push(standbyModule);

    const alertsModule = new AlertsModule(new LocalAlertsStore(), {
      onPulse: ({ color, label, durationMs }) => {
        void standbyModule.executeAction('trigger_alert_pulse', { color, label, durationMs });
      },
      onWebhook: (url, body) => {
        void fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(3000),
        }).catch(() => {});
      },
    });
    modules.push(alertsModule);

    // Bridge agent notifications/pending prompts through AlertsModule
    let lastNotifId = agentsModule.getState().notifications[0]?.id || '';
    let lastPendingCount = agentsModule.getState().pendingRequests.length;
    agentsModule.subscribe((rawState) => {
      const ag = rawState as ReturnType<HarnessModule['getState']>;
      const notif = ag.notifications[0];
      if (notif && notif.id !== lastNotifId) {
        lastNotifId = notif.id;
        alertsModule.emitEvent(
          notif.outcome === 'failed' ? 'agents:failed' : 'agents:done',
          `${notif.harnessName || 'Agente'}: ${notif.title}`.slice(0, 60)
        );
      }
      const pendingCount = ag.pendingRequests.length;
      if (pendingCount > lastPendingCount) {
        const latest = ag.pendingRequests[0];
        alertsModule.emitEvent(
          'agents:pending',
          `${latest?.harnessName || 'Agente'}: espera aprobación`.slice(0, 60)
        );
      }
      lastPendingCount = pendingCount;
    });

    // Bridge cameras motion events through AlertsModule
    let lastMotionId = camerasModule.getState().lastMotionNotification?.id || '';
    camerasModule.subscribe((rawState) => {
      const cs = rawState as ReturnType<CamerasModule['getState']>;
      const mot = cs.lastMotionNotification;
      if (mot && mot.id !== lastMotionId) {
        lastMotionId = mot.id;
        alertsModule.emitEvent('cameras:motion', `Movimiento: ${mot.cameraName || 'Cámara'}`);
      }
    });

    // Bridge OBS live state through AlertsModule
    if (obsModule) {
      let wasStreaming = obsModule.getState().streaming;
      obsModule.subscribe((rawState) => {
        const os = rawState as ReturnType<ObsModule['getState']>;
        if (os.streaming && !wasStreaming) {
          alertsModule.emitEvent('obs:live', 'OBS en vivo');
        }
        wasStreaming = os.streaming;
      });
    }

    // Bridge standby battery/temperature thresholds through AlertsModule
    standbyModule.subscribe((rawState) => {
      const sb = rawState as ReturnType<StandbyModule['getState']>;
      const t = sb.telemetry;
      if (!t) return;
      if (t.temperatureC !== null && t.temperatureC >= 42) {
        alertsModule.emitEvent('standby:overheat', `Reloj caliente (${t.temperatureC}°C)`);
      } else if (t.charging && t.batteryPercent !== null && t.batteryPercent >= sb.config.batteryAlertPercent) {
        alertsModule.emitEvent('standby:battery_high', `Batería reloj al ${t.batteryPercent}%`);
      } else if (!t.charging && t.batteryPercent !== null && t.batteryPercent <= 20) {
        alertsModule.emitEvent('standby:battery_low', `Batería reloj baja (${t.batteryPercent}%)`);
      }
    });
  }

  // Application Orchestrator
  const orchestrator = new DeckOrchestratorService(modules, telemetry, browserBridge);

  // Auth & Inbound Adapter (WebSocket + HTTP)
  const auth = new LocalAuthAdapter();
  const gateway = new WebSocketGateway(
    orchestrator,
    browserBridge,
    auth,
    '2.2.0',
    bootMode,
    options.onHandoffRequest,
    screenshotPort,
    remoteDesktopPort,
    sharedWallpaperBank
  );
  gatewayRef = gateway;

  return {
    async start(port: number) {
      await gateway.start(port);
    },
    stop() {
      gateway.stop();
      steamModule?.dispose();
      recompModule?.dispose();
      systemModule.dispose();
      agentsModule?.dispose();
      camerasModule?.dispose();
      macrosModule?.dispose();
      obsModule?.dispose();
      shareModule?.dispose();
      devicesModule?.dispose();
      windowControl.dispose();
      telemetry.dispose();
    },
    getLocalIp() {
      return telemetry.getSnapshot(browserBridge.isConnected()).ip;
    },
    getActivePairingCode() {
      return auth.getActivePairingCode();
    },
    getPairedDeviceCount() {
      return auth.listDevices().length;
    },
  };
}
