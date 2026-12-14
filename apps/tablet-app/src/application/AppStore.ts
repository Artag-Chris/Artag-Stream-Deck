import {
  INITIAL_RECOMP_STATE,
  INITIAL_STEAM_STATE,
  INITIAL_YOUTUBE_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type RecompState,
  type SteamState,
  type SystemTelemetry,
  type YouTubeState,
} from '@artag/contracts';
import type { ConnectionStatus, DeckClientPort } from '../domain/DeckClientPort';

const STORAGE_HOST_KEY = 'artag_server_host';
const DEFAULT_HOST = '192.168.80.11:3030';

export interface AppState {
  serverHost: string;
  connectionStatus: ConnectionStatus;
  activeView: 'home' | string;
  modules: ModuleDescriptor[];
  moduleStates: Record<string, unknown>;
  telemetry: SystemTelemetry | null;
  toast: { message: string; isError: boolean; id: number } | null;
  settingsOpen: boolean;
}

type Listener = (state: AppState) => void;

export class AppStore {
  private state: AppState;
  private readonly listeners = new Set<Listener>();
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastCounter = 0;

  constructor(private readonly client: DeckClientPort) {
    const savedHost = localStorage.getItem(STORAGE_HOST_KEY) || DEFAULT_HOST;
    this.state = {
      serverHost: savedHost,
      connectionStatus: 'disconnected',
      activeView: 'home',
      modules: [
        {
          id: 'youtube',
          name: 'YouTube',
          subtitle: 'Reproductor, volumen y búsqueda',
          icon: 'youtube',
          accentColor: '#ff0033',
          category: 'media',
          capabilities: [],
          available: true,
        },
        {
          id: 'steam',
          name: 'Steam',
          subtitle: 'Biblioteca, lanzar y cerrar juegos',
          icon: 'steam',
          accentColor: '#1b9fff',
          category: 'streaming',
          capabilities: [],
          available: true,
        },
        {
          id: 'recomp',
          name: 'RecompLauncher',
          subtitle: 'Recompilaciones, mods y catálogo',
          icon: 'recomp',
          accentColor: '#a855f7',
          category: 'streaming',
          capabilities: [],
          available: true,
        },
      ],
      moduleStates: {
        youtube: { ...INITIAL_YOUTUBE_STATE },
        steam: { ...INITIAL_STEAM_STATE },
        recomp: { ...INITIAL_RECOMP_STATE },
      },
      telemetry: null,
      toast: null,
      settingsOpen: false,
    };

    this.client.onStatusChange((status) => {
      this.patch({ connectionStatus: status });
    });

    this.client.onMessage((msg) => {
      if (msg.type === 'hello') {
        this.patch({
          modules: msg.modules,
          moduleStates: { ...this.state.moduleStates, ...msg.states },
          telemetry: msg.telemetry,
        });
      } else if (msg.type === 'telemetry') {
        this.patch({ telemetry: msg.telemetry });
      } else if (msg.type === 'module:state') {
        this.patch({
          moduleStates: {
            ...this.state.moduleStates,
            [msg.moduleId]: msg.state,
          },
        });
      } else if (msg.type === 'modules:list:result') {
        this.patch({ modules: msg.modules });
      }
    });
  }

  start(): void {
    this.client.connect(this.state.serverHost);
  }

  getState(): AppState {
    return this.state;
  }

  getYouTubeState(): YouTubeState {
    return (this.state.moduleStates.youtube as YouTubeState) || INITIAL_YOUTUBE_STATE;
  }

  getSteamState(): SteamState {
    return (this.state.moduleStates.steam as SteamState) || INITIAL_STEAM_STATE;
  }

  getRecompState(): RecompState {
    return (this.state.moduleStates.recomp as RecompState) || INITIAL_RECOMP_STATE;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setServerHost(host: string): void {
    const clean = host.trim();
    if (!clean) return;
    localStorage.setItem(STORAGE_HOST_KEY, clean);
    this.patch({ serverHost: clean, settingsOpen: false });
    this.client.connect(clean);
    this.showToast(`Conectando a ${clean}...`);
  }

  setSettingsOpen(open: boolean): void {
    this.patch({ settingsOpen: open });
  }

  goHome(): void {
    this.patch({ activeView: 'home' });
  }

  async openModule(moduleId: string): Promise<void> {
    this.haptic();
    this.patch({ activeView: moduleId });

    if (this.state.connectionStatus !== 'connected') {
      this.showToast('PC desconectado. Revisa la IP en Ajustes.', true);
      return;
    }

    const { result, state } = await this.client.openModule(moduleId);
    if (state) {
      this.patch({
        moduleStates: {
          ...this.state.moduleStates,
          [moduleId]: state,
        },
      });
    }
    if (result.ok) {
      if (result.message) this.showToast(result.message);
    } else {
      this.showToast(result.error || 'Error abriendo módulo', true);
    }
  }

  async triggerAction(
    moduleId: string,
    action: string,
    payload?: Record<string, unknown>,
    silent = false
  ): Promise<ActionResult> {
    this.haptic();
    if (this.state.connectionStatus !== 'connected') {
      const err: ActionResult = { ok: false, error: 'Sin conexión con el PC' };
      this.showToast(err.error!, true);
      return err;
    }

    const res = await this.client.executeAction(moduleId, action, payload);
    if (!silent) {
      if (res.ok && res.message) {
        this.showToast(res.message);
      } else if (!res.ok) {
        this.showToast(res.error || 'Error ejecutando acción', true);
      }
    }
    return res;
  }

  showToast(message: string, isError = false): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.patch({
      toast: { message, isError, id: ++this.toastCounter },
    });
    this.toastTimer = setTimeout(() => {
      this.patch({ toast: null });
    }, 3000);
  }

  private haptic(): void {
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(14);
    }
  }

  private patch(partial: Partial<AppState>): void {
    this.state = { ...this.state, ...partial };
    for (const l of this.listeners) {
      l(this.state);
    }
  }
}
