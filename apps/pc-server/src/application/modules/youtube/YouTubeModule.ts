import {
  INITIAL_YOUTUBE_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type YouTubeActionType,
  type YouTubeState,
  type YouTubeVideoResult,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';
import type { BrowserBridgePort } from '../../../domain/ports/out/BrowserBridgePort.js';
import type { YouTubeSearchPort } from '../../../domain/ports/out/YouTubeSearchPort.js';

const BROWSER_TITLE_HINTS = ['YouTube', 'Comet', 'Google Chrome', 'Microsoft Edge', 'Brave', 'Opera'];
const BROWSER_PROCESS_HINTS = ['comet', 'chrome', 'msedge', 'brave', 'opera', 'firefox'];

export class YouTubeModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'youtube',
    name: 'YouTube',
    subtitle: 'Reproductor, volumen y búsqueda',
    icon: 'youtube',
    accentColor: '#ff0033',
    category: 'media',
    capabilities: [
      'focus',
      'play_pause',
      'next',
      'previous',
      'seek_forward',
      'seek_backward',
      'volume_up',
      'volume_down',
      'volume_set',
      'mute_toggle',
      'fullscreen_toggle',
      'theater_toggle',
      'captions_toggle',
      'go_home',
      'search',
      'play_video',
      'switch_tab',
      'close_tab',
    ],
    available: true,
  };

  private state: YouTubeState = { ...INITIAL_YOUTUBE_STATE };
  private readonly listeners = new Set<StateChangeCallback>();

  constructor(
    private readonly windowControl: WindowControlPort,
    private readonly browserBridge: BrowserBridgePort,
    private readonly youtubeSearch: YouTubeSearchPort
  ) {
    this.browserBridge.onEvent('youtube', (event, payload) => {
      if (event === 'state' && payload && typeof payload === 'object') {
        this.applyYouTubeState(payload as Partial<YouTubeState>);
      }
    });

    this.browserBridge.onConnectionChange((connected) => {
      if (connected) {
        this.patchState({
          connected: true,
          updatedAt: Date.now(),
        });
        return;
      }

      this.patchState({
        connected: false,
        tabOpen: false,
        playing: false,
        title: 'Sin reproducción activa',
        channel: 'YouTube',
        thumbnail: '',
        videoId: null,
        url: null,
        currentTime: 0,
        duration: 0,
        volume: 100,
        muted: false,
        isFullscreen: false,
        isTheater: false,
        captionsEnabled: false,
        tabs: [],
        activeTabId: null,
        updatedAt: Date.now(),
      });
    });
  }

  private applyYouTubeState(partial: Partial<YouTubeState>): void {
    const next: Partial<YouTubeState> = {
      ...partial,
      connected: true,
      updatedAt: Date.now(),
    };

    if (partial.tabOpen === false) {
      Object.assign(next, {
        tabOpen: false,
        playing: false,
        title: 'Sin reproducción activa',
        channel: 'YouTube',
        thumbnail: '',
        videoId: null,
        url: null,
        currentTime: 0,
        duration: 0,
        volume: 100,
        muted: false,
        isFullscreen: false,
        isTheater: false,
        captionsEnabled: false,
        tabs: Array.isArray(partial.tabs) ? partial.tabs : [],
        activeTabId: partial.activeTabId ?? null,
      });
    }

    this.patchState(next);
  }

  getState(): YouTubeState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patchState(partial: Partial<YouTubeState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  async onOpen(): Promise<ActionResult> {
    return this.ensureYouTubeFocused();
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const ytAction = action as YouTubeActionType;

    switch (ytAction) {
      case 'focus':
        return this.ensureYouTubeFocused();

      case 'close_tab': {
        if (!this.browserBridge.isConnected()) {
          return { ok: false, error: 'Extensión del navegador offline' };
        }
        const tabId = Number(payload.tabId);
        const cmdPayload = Number.isFinite(tabId) && tabId > 0 ? { tabId } : {};
        const res = await this.browserBridge.sendCommand<{
          state?: Partial<YouTubeState> | null;
          tabs?: YouTubeState['tabs'];
          activeTabId?: number | null;
          message?: string;
        }>('youtube', 'close_tab', cmdPayload);
        if (!res.ok) {
          return { ok: false, error: res.error || 'No se pudo cerrar la pestaña' };
        }
        const remainingTabs = Array.isArray(res.data?.tabs) ? res.data.tabs : [];
        if (remainingTabs.length === 0) {
          this.applyYouTubeState({
            tabOpen: false,
            tabs: [],
            activeTabId: null,
          });
        } else if (res.data?.state) {
          this.applyYouTubeState({
            ...res.data.state,
            tabOpen: true,
            tabs: remainingTabs,
            activeTabId: res.data.activeTabId ?? null,
          });
        } else {
          this.patchState({
            connected: true,
            tabs: remainingTabs,
            activeTabId: res.data?.activeTabId ?? this.state.activeTabId,
            updatedAt: Date.now(),
          });
        }
        return {
          ok: true,
          message: res.data?.message || 'Pestaña de YouTube cerrada',
        };
      }

      case 'switch_tab': {
        const tabId = Number(payload.tabId);
        if (!Number.isFinite(tabId)) {
          return { ok: false, error: 'Falta tabId para cambiar de pestaña' };
        }
        if (!this.browserBridge.isConnected()) {
          return { ok: false, error: 'Extensión del navegador offline' };
        }
        const res = await this.browserBridge.sendCommand<{
          state?: Partial<YouTubeState>;
          tabs?: YouTubeState['tabs'];
          activeTabId?: number | null;
          message?: string;
        }>('youtube', 'switch_tab', { tabId });
        if (!res.ok) {
          return { ok: false, error: res.error || 'No se pudo cambiar de pestaña' };
        }
        if (res.data?.state) {
          this.applyYouTubeState({
            ...res.data.state,
            tabOpen: true,
            tabs: res.data.tabs ?? this.state.tabs,
            activeTabId: res.data.activeTabId ?? tabId,
          });
        } else {
          this.patchState({
            connected: true,
            activeTabId: res.data?.activeTabId ?? tabId,
            tabs: res.data?.tabs ?? this.state.tabs,
            updatedAt: Date.now(),
          });
        }
        return {
          ok: true,
          message: res.data?.message || 'Pestaña de YouTube cambiada',
        };
      }

      case 'search': {
        const query = typeof payload.query === 'string' ? payload.query.trim() : '';
        if (!query) {
          return { ok: false, error: 'Escribe qué video quieres buscar' };
        }
        try {
          const results = await this.youtubeSearch.search(query, 10);
          this.patchState({
            searchQuery: query,
            searchResults: results,
            updatedAt: Date.now(),
          });
          return {
            ok: true,
            message: `${results.length} resultados para "${query}"`,
            data: { results },
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Error buscando en YouTube',
          };
        }
      }

      case 'play_video': {
        const videoId = typeof payload.videoId === 'string' ? payload.videoId.trim() : '';
        const rawUrl = typeof payload.url === 'string' ? payload.url.trim() : '';
        const targetUrl =
          rawUrl || (videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` : '');

        if (!targetUrl) {
          return { ok: false, error: 'Falta videoId o url para reproducir' };
        }

        if (this.browserBridge.isConnected()) {
          const res = await this.browserBridge.sendCommand('youtube', 'play_video', {
            videoId,
            url: targetUrl,
          });
          if (res.ok) {
            return { ok: true, message: 'Reproduciendo video en YouTube' };
          }
        }

        await this.windowControl.openUrl(targetUrl);
        await this.focusBrowserWindow();
        return { ok: true, message: 'Abriendo video en YouTube' };
      }

      case 'go_home':
        if (this.browserBridge.isConnected()) {
          const res = await this.browserBridge.sendCommand('youtube', 'go_home');
          return res.ok
            ? { ok: true, message: 'Inicio de YouTube' }
            : { ok: false, error: res.error || 'No se pudo ir al inicio' };
        }
        await this.windowControl.openUrl('https://www.youtube.com');
        return { ok: true, message: 'Abriendo inicio de YouTube' };

      case 'play_pause':
      case 'next':
      case 'previous':
      case 'seek_forward':
      case 'seek_backward':
      case 'volume_up':
      case 'volume_down':
      case 'volume_set':
      case 'mute_toggle':
      case 'fullscreen_toggle':
      case 'theater_toggle':
      case 'captions_toggle':
        return this.dispatchPlayerCommand(ytAction, payload);

      default:
        return { ok: false, error: `Acción no soportada en YouTube: ${action}` };
    }
  }

  private async ensureYouTubeFocused(): Promise<ActionResult> {
    if (this.browserBridge.isConnected()) {
      const res = await this.browserBridge.sendCommand<{
        created?: boolean;
        state?: Partial<YouTubeState>;
        tabs?: YouTubeState['tabs'];
        activeTabId?: number | null;
      }>('youtube', 'ensure_tab');

      if (res.ok) {
        if (res.data?.state) {
          this.applyYouTubeState({
            ...res.data.state,
            tabOpen: true,
            tabs: res.data.tabs ?? this.state.tabs,
            activeTabId: res.data.activeTabId ?? this.state.activeTabId,
          });
        } else {
          this.patchState({
            connected: true,
            tabOpen: true,
            tabs: res.data?.tabs ?? this.state.tabs,
            activeTabId: res.data?.activeTabId ?? this.state.activeTabId,
            updatedAt: Date.now(),
          });
        }

        return {
          ok: true,
          message: res.data?.created ? 'YouTube abierto y enfocado' : 'YouTube enfocado',
        };
      }
    }

    // Fallback sin extensión conectada: buscar ventana con título YouTube en Windows
    const focusedYT = await this.windowControl.focusWindowByTitle(['YouTube']);
    if (focusedYT) {
      return { ok: true, message: 'Ventana de YouTube enfocada' };
    }

    // Si no estaba abierto, abrir YouTube en el navegador predeterminado
    await this.windowControl.openUrl('https://www.youtube.com');
    return {
      ok: true,
      message: 'Abriendo YouTube (activa la extensión del navegador para control completo)',
    };
  }

  private async focusBrowserWindow(): Promise<void> {
    const byTitle = await this.windowControl.focusWindowByTitle(['YouTube']);
    if (byTitle) return;
    const byBrowserTitle = await this.windowControl.focusWindowByTitle(BROWSER_TITLE_HINTS);
    if (byBrowserTitle) return;
    await this.windowControl.focusWindowByProcess(BROWSER_PROCESS_HINTS);
  }

  private async dispatchPlayerCommand(
    action: YouTubeActionType,
    payload: Record<string, unknown>
  ): Promise<ActionResult> {
    if (this.browserBridge.isConnected()) {
      const res = await this.browserBridge.sendCommand<{ state?: Partial<YouTubeState>; message?: string }>(
        'youtube',
        action,
        payload
      );
      if (res.ok) {
        if (res.data?.state) {
          this.applyYouTubeState({
            ...res.data.state,
            tabOpen: true,
          });
        }
        return { ok: true, message: res.data?.message || this.labelForAction(action) };
      }
      return { ok: false, error: res.error || `No se pudo ejecutar ${action}` };
    }

    // Fallback básico por teclas multimedia de Windows si aún no conectan la extensión
    const fallbackMap: Partial<Record<YouTubeActionType, 'play_pause' | 'next' | 'prev' | 'vol_up' | 'vol_down' | 'vol_mute'>> = {
      play_pause: 'play_pause',
      next: 'next',
      previous: 'prev',
      volume_up: 'vol_up',
      volume_down: 'vol_down',
      mute_toggle: 'vol_mute',
    };

    const mediaKey = fallbackMap[action];
    if (mediaKey) {
      await this.windowControl.sendMediaKey(mediaKey);
      return {
        ok: true,
        message: `${this.labelForAction(action)} (modo sistema — instala la extensión para control exclusivo de YouTube)`,
      };
    }

    return {
      ok: false,
      error: 'Conecta la extensión Artag Browser Bridge en Chrome/Edge para usar este control',
    };
  }

  private labelForAction(action: YouTubeActionType): string {
    const labels: Record<YouTubeActionType, string> = {
      focus: 'YouTube enfocado',
      play_pause: 'Play / Pausa',
      next: 'Siguiente video',
      previous: 'Video anterior',
      seek_forward: '+10 segundos',
      seek_backward: '-10 segundos',
      volume_up: 'Volumen +',
      volume_down: 'Volumen -',
      volume_set: 'Volumen actualizado',
      mute_toggle: 'Silenciar / Activar audio',
      fullscreen_toggle: 'Pantalla completa',
      theater_toggle: 'Modo cine',
      captions_toggle: 'Subtítulos',
      go_home: 'Inicio de YouTube',
      search: 'Búsqueda completada',
      play_video: 'Reproduciendo video',
      switch_tab: 'Cambiando pestaña de YouTube',
      close_tab: 'Pestaña de YouTube cerrada',
    };
    return labels[action] ?? action;
  }
}

export type { YouTubeVideoResult };
