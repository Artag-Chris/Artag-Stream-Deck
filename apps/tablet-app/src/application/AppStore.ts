import {
  INITIAL_ANTIGRAVITY_STATE,
  INITIAL_CAMERAS_STATE,
  INITIAL_MACROS_STATE,
  INITIAL_RECOMP_STATE,
  INITIAL_STEAM_STATE,
  INITIAL_SYSTEM_STATE,
  INITIAL_YOUTUBE_STATE,
  type ActionResult,
  type AntigravityNotification,
  type AntigravityPendingPrompt,
  type AntigravityPromptOption,
  type AntigravityState,
  type CameraItem,
  type CameraMotionEvent,
  type CameraMotionNotification,
  type CamerasState,
  type MacrosState,
  type ModuleDescriptor,
  type RecompState,
  type SteamState,
  type SystemState,
  type SystemTelemetry,
  type YouTubeState,
} from '@artag/contracts';
import type { ConnectionStatus, DeckClientPort } from '../domain/DeckClientPort';

const STORAGE_PROFILES_KEY = 'artag_pc_profiles_v2';
const STORAGE_ACTIVE_ID_KEY = 'artag_active_pc_id_v2';
const STORAGE_SOUND_ALERTS_KEY = 'artag_sound_alerts';
const STORAGE_MODULE_ORDER_KEY = 'artag_module_order_v1';
const STORAGE_PROMPT_OUTBOX_KEY = 'artag_prompt_outbox_v1';
const STORAGE_WOL_RELAY_KEY = 'artag_wol_relay_v1';
const LEGACY_HOST_KEY = 'artag_server_host';
const DEFAULT_HOST = '192.168.80.11:3030';

export type ConnectionMode = 'local' | 'remote';

export interface ServerProfile {
  id: string;
  name: string;
  address: string;
  remoteAddress?: string;
  macAddress?: string;
  mode?: ConnectionMode;
  token?: string;
}

export interface WolRelayConfig {
  url: string;
  token: string;
}

export interface WolNeighbor {
  ip: string;
  mac: string;
  state: string;
}

export interface ArtagNativeBridge {
  notifyTaskDone?: (title: string, body: string) => void;
  syncBackgroundService?: (wsUrl: string, token: string, enabled: boolean) => void;
  syncRelayBackgroundService?: (relayUrl: string, relayToken: string, enabled: boolean) => void;
  requestNotificationPermission?: () => void;
  openAndroidApp?: (packageName: string) => boolean;
  sendLocalWol?: (mac: string) => boolean;
  shareText?: (title: string, text: string) => boolean;
  openExternalUrl?: (url: string) => boolean;
}

export function getNativeBridge(): ArtagNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { ArtagNative?: ArtagNativeBridge };
  return w.ArtagNative ?? null;
}

export function normalizeServerAddress(address: string): string {
  const clean = address.trim().replace(/\/+$/, '');
  if (/^((\d{1,3}\.){3}\d{1,3}|localhost)$/i.test(clean)) {
    return `${clean}:3030`;
  }
  return clean;
}

export function resolveProfileAddress(profile: ServerProfile): string {
  if (profile.mode === 'remote' && profile.remoteAddress?.trim()) {
    return normalizeServerAddress(profile.remoteAddress);
  }
  return normalizeServerAddress(profile.address);
}

export function buildHttpBaseUrl(address: string): string {
  const raw = normalizeServerAddress(address);
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^wss:\/\//i.test(raw)) return raw.replace(/^wss:\/\//i, 'https://');
  if (/^ws:\/\//i.test(raw)) return raw.replace(/^ws:\/\//i, 'http://');
  const isIpOrLocal =
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(raw) ||
    /^localhost(:\d+)?$/i.test(raw) ||
    raw.includes(':');
  return `${isIpOrLocal ? 'http://' : 'https://'}${raw}`;
}

export function normalizeMacAddress(mac: string): string {
  const hex = mac.trim().replace(/[^0-9a-fA-F]/g, '');
  if (hex.length !== 12) return '';
  return (hex.match(/.{2}/g) || []).join(':').toUpperCase();
}

export function buildWolRelayBaseUrl(rawUrl: string): string {
  let clean = rawUrl.trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/^((\d{1,3}\.){3}\d{1,3}|localhost)$/i.test(clean)) {
    clean = `${clean}:3031`;
  }
  if (/^https?:\/\//i.test(clean)) return clean;
  const isIpOrPort =
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(clean) ||
    /^localhost(:\d+)?$/i.test(clean) ||
    clean.includes(':');
  return `${isIpOrPort ? 'http://' : 'https://'}${clean}`;
}

export interface QueuedPrompt {
  clientMsgId: string;
  prompt: string;
  createdAt: number;
  attempts: number;
}

export interface AppState {
  profiles: ServerProfile[];
  activeProfileId: string;
  serverHost: string;
  connectionStatus: ConnectionStatus;
  activeView: 'home' | string;
  modules: ModuleDescriptor[];
  moduleOrder: string[];
  reorderMode: boolean;
  moduleStates: Record<string, unknown>;
  telemetry: SystemTelemetry | null;
  toast: { message: string; isError: boolean; id: number } | null;
  settingsOpen: boolean;
  soundAlertsEnabled: boolean;
  activeAlert: AntigravityNotification | null;
  activePendingPrompt: AntigravityPendingPrompt | null;
  promptOutbox: QueuedPrompt[];
  wolRelay: WolRelayConfig;
  authNeeded: boolean;
}

type Listener = (state: AppState) => void;

function loadProfiles(): { profiles: ServerProfile[]; activeId: string } {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ServerProfile[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Sanitize accidental 6-digit pairing codes saved as raw tokens
        const sanitized = parsed.map((p) =>
          p.token && /^\d{6}$/.test(p.token.trim()) ? { ...p, token: undefined } : p
        );
        const savedActive = localStorage.getItem(STORAGE_ACTIVE_ID_KEY);
        const activeId = sanitized.some((p) => p.id === savedActive)
          ? savedActive!
          : sanitized[0].id;
        return { profiles: sanitized, activeId };
      }
    }
  } catch {
    // fallback to default
  }

  const legacyHost = localStorage.getItem(LEGACY_HOST_KEY) || DEFAULT_HOST;
  const initial: ServerProfile = {
    id: 'pc_default',
    name: 'PC Principal',
    address: legacyHost,
  };
  return { profiles: [initial], activeId: initial.id };
}

export class AppStore {
  private state: AppState;
  private readonly listeners = new Set<Listener>();
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastCounter = 0;
  private lastSeenNotifId: string | null = null;
  private lastSeenPromptId: string | null = null;
  private lastSeenSteamDlId: string | null = null;
  private lastSeenMotionId: string | null = null;
  private relayPollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly handledPromptIds = new Set<string>();
  private flushingOutbox = false;
  private outboxRetryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly client: DeckClientPort) {
    const { profiles, activeId } = loadProfiles();
    const activeProfile = profiles.find((p) => p.id === activeId) || profiles[0];

    this.state = {
      profiles,
      activeProfileId: activeProfile.id,
      serverHost: activeProfile.address,
      connectionStatus: 'disconnected',
      activeView: 'home',
      moduleOrder: this.loadModuleOrder(),
      reorderMode: false,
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
          id: 'system',
          name: 'Utilidades PC',
          subtitle: 'Control Windows, Specs y Gaming HUD',
          icon: 'system',
          accentColor: '#10b981',
          category: 'system',
          capabilities: [],
          available: true,
        },
        {
          id: 'cameras',
          name: 'Cámaras & Sensor',
          subtitle: 'Cámaras IP/Proxmox en vivo y alertas de movimiento',
          icon: 'camera',
          accentColor: '#10b981',
          category: 'streaming',
          capabilities: ['live_view', 'add_camera', 'motion_sensor', 'alerts'],
          available: true,
        },
        {
          id: 'macros',
          name: 'Macros & Lanzador',
          subtitle: 'Botones rápidos: apps, URLs, carpetas y atajos',
          icon: 'macros',
          accentColor: '#f59e0b',
          category: 'productivity',
          capabilities: [
            'refresh',
            'run_macro',
            'save_macro',
            'delete_macro',
            'reorder_macros',
          ],
          available: true,
        },
      ],
      moduleStates: {
        youtube: { ...INITIAL_YOUTUBE_STATE },
        steam: { ...INITIAL_STEAM_STATE },
        recomp: { ...INITIAL_RECOMP_STATE },
        system: { ...INITIAL_SYSTEM_STATE },
        antigravity: { ...INITIAL_ANTIGRAVITY_STATE },
        cameras: { ...INITIAL_CAMERAS_STATE },
        macros: { ...INITIAL_MACROS_STATE },
      },
      telemetry: null,
      toast: null,
      settingsOpen: false,
      soundAlertsEnabled: localStorage.getItem(STORAGE_SOUND_ALERTS_KEY) !== 'false',
      activeAlert: null,
      activePendingPrompt: null,
      promptOutbox: this.loadPromptOutbox(),
      wolRelay: this.loadWolRelayConfig(),
      authNeeded: false,
    };

    this.client.onStatusChange((status) => {
      this.patch({
        connectionStatus: status,
        ...(status === 'connected' ? { authNeeded: false } : {}),
      });
      if (status === 'connected' && this.state.promptOutbox.length > 0) {
        void this.flushPromptOutbox();
      }
    });

    this.client.onMessage((msg) => {
      if (msg.type === 'hello') {
        const incomingModules = msg.modules.some((m) => m.id === 'cameras')
          ? msg.modules
          : [
              ...msg.modules,
              {
                id: 'cameras',
                name: 'Cámaras & Sensor',
                subtitle: 'Cámaras IP/Proxmox en vivo y alertas de movimiento',
                icon: 'camera',
                accentColor: '#10b981',
                category: 'streaming' as const,
                capabilities: ['live_view', 'add_camera', 'motion_sensor', 'alerts'],
                available: true,
              },
            ];

        // Dynamically adapt visible modules to what the connected PC supports
        const activeViewValid =
          this.state.activeView === 'home' ||
          incomingModules.some((m) => m.id === this.state.activeView);

        const incomingCamState = (msg.states?.cameras as CamerasState | undefined) || undefined;
        if (incomingCamState?.lastMotionNotification?.id && !this.lastSeenMotionId) {
          this.lastSeenMotionId = incomingCamState.lastMotionNotification.id;
        }

        this.patch({
          modules: incomingModules,
          activeView: activeViewValid ? this.state.activeView : 'home',
          moduleStates: {
            youtube: { ...INITIAL_YOUTUBE_STATE },
            steam: { ...INITIAL_STEAM_STATE },
            recomp: { ...INITIAL_RECOMP_STATE },
            system: { ...INITIAL_SYSTEM_STATE },
            antigravity: { ...INITIAL_ANTIGRAVITY_STATE },
            cameras: { ...INITIAL_CAMERAS_STATE },
            macros: { ...INITIAL_MACROS_STATE },
            ...msg.states,
          },
          telemetry: msg.telemetry,
        });

        if (this.state.wolRelay.url && this.state.wolRelay.token) {
          void this.client.executeAction('cameras', 'configure_relay', {
            url: this.state.wolRelay.url,
            token: this.state.wolRelay.token,
          });
        }
      } else if (msg.type === 'telemetry') {
        this.patch({ telemetry: msg.telemetry });
      } else if (msg.type === 'module:state') {
        const nextStates = {
          ...this.state.moduleStates,
          [msg.moduleId]: msg.state,
        };
        let nextAlert = this.state.activeAlert;
        let nextPrompt = this.state.activePendingPrompt;
        if (msg.moduleId === 'antigravity') {
          const ag = msg.state as AntigravityState;
          if (ag?.lastNotification && ag.lastNotification.id !== this.lastSeenNotifId) {
            this.lastSeenNotifId = ag.lastNotification.id;
            nextAlert = ag.lastNotification;
            this.triggerCompletionAlert(ag.lastNotification.title);
          }
          if (ag?.pendingPrompt && ag.pendingPrompt.id !== this.lastSeenPromptId) {
            this.lastSeenPromptId = ag.pendingPrompt.id;
            nextPrompt = ag.pendingPrompt;
            this.triggerCompletionAlert(
              `⚡ ${ag.pendingPrompt.title}`,
              ag.pendingPrompt.detail || 'Toca para elegir una opción en Artag Stream Deck'
            );
          } else if (!ag?.pendingPrompt && nextPrompt) {
            nextPrompt = null;
          }
        } else if (msg.moduleId === 'steam') {
          const st = msg.state as SteamState;
          if (st?.lastDownloadNotification && st.lastDownloadNotification.id !== this.lastSeenSteamDlId) {
            this.lastSeenSteamDlId = st.lastDownloadNotification.id;
            nextAlert = {
              id: st.lastDownloadNotification.id,
              conversationId: 'steam',
              title: `${st.lastDownloadNotification.gameName} listo para jugar`,
              finishedAt: st.lastDownloadNotification.finishedAt,
            };
            this.triggerCompletionAlert(
              `🎮 Juego descargado: ${st.lastDownloadNotification.gameName}`,
              'Ya está instalado en Steam y listo para jugar.'
            );
          }
        } else if (msg.moduleId === 'cameras') {
          const camSt = msg.state as CamerasState;
          const mNotif = camSt?.lastMotionNotification;
          if (mNotif?.id) {
            if (!this.lastSeenMotionId) {
              this.lastSeenMotionId = mNotif.id;
            } else if (mNotif.id !== this.lastSeenMotionId) {
              this.lastSeenMotionId = mNotif.id;
              nextAlert = {
                id: mNotif.id,
                conversationId: 'cameras',
                title: `Movimiento en ${mNotif.cameraName} (${mNotif.score}%)`,
                finishedAt: mNotif.detectedAt,
              };
              this.triggerCompletionAlert(
                `🚨 Movimiento detectado: ${mNotif.cameraName}`,
                `Cambio en escena: ${mNotif.score}% — Toca para ver cámara en vivo`
              );
            }
          }
        }
        this.patch({
          moduleStates: nextStates,
          activeAlert: nextAlert,
          activePendingPrompt: nextPrompt,
        });
      } else if (msg.type === 'modules:list:result') {
        this.patch({ modules: msg.modules });
      }
    });
  }

  start(): void {
    const active = this.getActiveProfile();
    if (active) {
      this.connectProfile(active);
    }
    this.syncNativeRelayService();
    this.startDirectRelayPolling();
    getNativeBridge()?.requestNotificationPermission?.();
  }

  private connectProfile(profile: ServerProfile): void {
    const addr = resolveProfileAddress(profile);
    this.patch({ authNeeded: false });
    this.client.connect(addr, profile.token);
    const httpBase = buildHttpBaseUrl(addr);
    const wsBase = httpBase.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + '/ws/client';
    getNativeBridge()?.syncBackgroundService?.(wsBase, profile.token || '', Boolean(profile.token));
    void this.verifyProfileAuth(profile.id, httpBase, profile.token);
  }

  private async verifyProfileAuth(
    profileId: string,
    httpBase: string,
    token?: string
  ): Promise<void> {
    try {
      const pingRes = await fetch(`${httpBase}/api/ping`);
      if (!pingRes.ok) return;
      const pingData = (await pingRes.json()) as { ok?: boolean; authRequired?: boolean };
      if (!pingData.ok || !pingData.authRequired) return;

      if (!token) {
        if (this.state.activeProfileId === profileId) {
          this.client.disconnect();
          this.patch({ authNeeded: true });
        }
        return;
      }

      const healthRes = await fetch(`${httpBase}/api/health`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (healthRes.status === 401 && this.state.activeProfileId === profileId) {
        const next = this.state.profiles.map((p) =>
          p.id === profileId ? { ...p, token: undefined } : p
        );
        this.persistProfiles(next, this.state.activeProfileId);
        this.client.disconnect();
        this.patch({ profiles: next, authNeeded: true });
        this.showToast('🔑 Falta vincular este dispositivo con un código de 6 dígitos del PC', true);
      }
    } catch {
      // PC offline or unreachable right now — keep normal WebSocket auto-reconnect
    }
  }

  getState(): AppState {
    return this.state;
  }

  getActiveProfile(): ServerProfile | undefined {
    return this.state.profiles.find((p) => p.id === this.state.activeProfileId);
  }

  /**
   * Construye una URL http(s) autenticada del servidor PC para recursos que se cargan
   * fuera de fetch (p. ej. <img src> de capturas). El token viaja como query porque
   * una etiqueta <img> no puede enviar cabeceras Authorization.
   */
  getServerMediaUrl(relativePath: string): string | null {
    const profile = this.getActiveProfile();
    if (!profile) return null;
    const path = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
    try {
      const base = buildHttpBaseUrl(resolveProfileAddress(profile));
      const url = new URL(`${base}${path}`);
      if (profile.token) url.searchParams.set('token', profile.token);
      return url.toString();
    } catch {
      return null;
    }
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

  getSystemState(): SystemState {
    return (this.state.moduleStates.system as SystemState) || INITIAL_SYSTEM_STATE;
  }

  getAntigravityState(): AntigravityState {
    return (this.state.moduleStates.antigravity as AntigravityState) || INITIAL_ANTIGRAVITY_STATE;
  }

  getCamerasState(): CamerasState {
    return (this.state.moduleStates.cameras as CamerasState) || INITIAL_CAMERAS_STATE;
  }

  getMacrosState(): MacrosState {
    return (this.state.moduleStates.macros as MacrosState) || INITIAL_MACROS_STATE;
  }

  private loadPromptOutbox(): QueuedPrompt[] {
    try {
      const raw = localStorage.getItem(STORAGE_PROMPT_OUTBOX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as QueuedPrompt[];
        if (Array.isArray(parsed)) {
          return parsed.filter((x) => typeof x?.clientMsgId === 'string' && typeof x?.prompt === 'string');
        }
      }
    } catch {
      // ignore
    }
    return [];
  }

  private persistPromptOutbox(queue: QueuedPrompt[]): void {
    try {
      localStorage.setItem(STORAGE_PROMPT_OUTBOX_KEY, JSON.stringify(queue));
    } catch {
      // ignore
    }
  }

  enqueueAntigravityPrompt(prompt: string): void {
    const clean = prompt.trim();
    if (!clean) return;
    this.haptic();
    const item: QueuedPrompt = {
      clientMsgId: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      prompt: clean,
      createdAt: Date.now(),
      attempts: 0,
    };
    const next = [...this.state.promptOutbox, item];
    this.persistPromptOutbox(next);
    this.patch({ promptOutbox: next });

    if (this.state.connectionStatus !== 'connected') {
      this.showToast(`⏳ En cola (${next.length}) — se enviará en orden al reconectar`);
      return;
    }
    void this.flushPromptOutbox();
  }

  async flushPromptOutbox(): Promise<void> {
    if (this.flushingOutbox) return;
    if (this.state.connectionStatus !== 'connected') return;
    if (this.state.promptOutbox.length === 0) return;

    this.flushingOutbox = true;
    if (this.outboxRetryTimer) {
      clearTimeout(this.outboxRetryTimer);
      this.outboxRetryTimer = null;
    }

    try {
      while (this.state.promptOutbox.length > 0 && this.state.connectionStatus === 'connected') {
        const current = this.state.promptOutbox[0];
        const res = await this.client.executeAction('antigravity', 'send_to_active_window', {
          prompt: current.prompt,
          clientMsgId: current.clientMsgId,
        });

        if (res.ok) {
          const remaining = this.state.promptOutbox.slice(1);
          this.persistPromptOutbox(remaining);
          this.patch({ promptOutbox: remaining });
          this.showToast(
            remaining.length > 0
              ? `✓ Entregado (${remaining.length} más en cola...)`
              : '✓ Prompt recibido en tu PC'
          );
        } else {
          const updated = this.state.promptOutbox.map((it, idx) =>
            idx === 0 ? { ...it, attempts: it.attempts + 1 } : it
          );
          this.persistPromptOutbox(updated);
          this.patch({ promptOutbox: updated });
          this.showToast('⏳ Reintentando envío en orden...', true);
          this.outboxRetryTimer = setTimeout(() => {
            void this.flushPromptOutbox();
          }, 3000);
          break;
        }
      }
    } finally {
      this.flushingOutbox = false;
    }
  }

  private loadModuleOrder(): string[] {
    try {
      const raw = localStorage.getItem(STORAGE_MODULE_ORDER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      // ignore
    }
    return [];
  }

  getOrderedModules(): ModuleDescriptor[] {
    const order = this.state.moduleOrder;
    if (order.length === 0) return this.state.modules;
    const rank = new Map<string, number>();
    order.forEach((id, idx) => rank.set(id, idx));
    return [...this.state.modules].sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : 9999;
      const rb = rank.has(b.id) ? rank.get(b.id)! : 9999;
      return ra - rb;
    });
  }

  setReorderMode(enabled: boolean): void {
    this.patch({ reorderMode: enabled });
  }

  reorderModules(fromId: string, toId: string): void {
    if (fromId === toId) return;
    const currentIds = this.getOrderedModules().map((m) => m.id);
    const fromIdx = currentIds.indexOf(fromId);
    const toIdx = currentIds.indexOf(toId);
    if (fromIdx === -1 || toIdx === -1) return;

    currentIds.splice(fromIdx, 1);
    currentIds.splice(toIdx, 0, fromId);

    // Merge with any stored IDs from other PCs so other PCs keep their saved order too
    const extraStored = this.state.moduleOrder.filter((id) => !currentIds.includes(id));
    const mergedOrder = [...currentIds, ...extraStored];

    localStorage.setItem(STORAGE_MODULE_ORDER_KEY, JSON.stringify(mergedOrder));
    this.haptic();
    this.patch({ moduleOrder: mergedOrder });
  }

  toggleSoundAlerts(): void {
    const next = !this.state.soundAlertsEnabled;
    localStorage.setItem(STORAGE_SOUND_ALERTS_KEY, String(next));
    this.patch({ soundAlertsEnabled: next });
    this.showToast(next ? 'Alertas con sonido activadas' : 'Alertas silenciadas');
  }

  dismissAlert(): void {
    const isSteam = this.state.activeAlert?.conversationId === 'steam';
    this.patch({ activeAlert: null });
    if (isSteam) {
      this.triggerAction('steam', 'dismiss_download_notification', undefined, true).catch(() => {});
    } else {
      this.triggerAction('antigravity', 'dismiss_notification', undefined, true).catch(() => {});
    }
  }

  dismissPendingPrompt(): void {
    this.patch({ activePendingPrompt: null });
  }

  isPromptHandled(promptId: string): boolean {
    return this.handledPromptIds.has(promptId);
  }

  async respondPendingPrompt(option: AntigravityPromptOption, explicitPromptId?: string): Promise<void> {
    const ag = this.getAntigravityState();
    const prompt = this.state.activePendingPrompt || ag.pendingPrompt;
    const promptId = explicitPromptId || prompt?.id;
    if (!promptId) return;
    if (this.handledPromptIds.has(promptId)) {
      this.showToast('Este comando ya fue ejecutado');
      return;
    }
    this.handledPromptIds.add(promptId);
    this.patch({ activePendingPrompt: null });
    await this.triggerAction('antigravity', 'respond_pending_prompt', {
      promptId,
      kind: option.kind,
      value: option.value,
    });
  }

  private triggerCompletionAlert(title?: string, summary?: string): void {
    getNativeBridge()?.notifyTaskDone?.(
      title || 'Tarea terminada en Antigravity',
      summary || 'Toca para abrir Artag Stream Deck y ver el resultado.'
    );
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate([120, 80, 120, 80, 220]);
    }
    if (!this.state.soundAlertsEnabled) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const playTone = (freq: number, start: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur);
      };
      playTone(587.33, now, 0.22); // D5
      playTone(880.0, now + 0.18, 0.35); // A5
    } catch {
      // Audio playback blocked before user gesture
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private persistProfiles(profiles: ServerProfile[], activeId: string): void {
    localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profiles));
    localStorage.setItem(STORAGE_ACTIVE_ID_KEY, activeId);
  }

  selectProfile(profileId: string): void {
    const target = this.state.profiles.find((p) => p.id === profileId);
    if (!target) return;
    this.persistProfiles(this.state.profiles, target.id);
    this.patch({
      activeProfileId: target.id,
      serverHost: resolveProfileAddress(target),
      activeView: 'home',
      telemetry: null,
      settingsOpen: false,
    });
    this.connectProfile(target);
    this.showToast(`Conectando a ${target.name}...`);
  }

  setProfileRemoteAddress(profileId: string, remoteAddress: string): void {
    const target = this.state.profiles.find((p) => p.id === profileId);
    if (!target) return;
    const cleanRemote = normalizeServerAddress(remoteAddress);
    const next = this.state.profiles.map((p) =>
      p.id === profileId
        ? {
            ...p,
            remoteAddress: cleanRemote || undefined,
            mode: (cleanRemote ? 'remote' : 'local') as ConnectionMode,
          }
        : p
    );
    const updated = next.find((p) => p.id === profileId)!;
    this.persistProfiles(next, this.state.activeProfileId);
    if (profileId === this.state.activeProfileId) {
      this.patch({
        profiles: next,
        serverHost: resolveProfileAddress(updated),
      });
      this.connectProfile(updated);
      this.showToast(
        cleanRemote
          ? `🌐 Conectando por IP Remota (${cleanRemote}) usando tu vinculación actual`
          : `🏠 Volviendo a IP Local (${updated.address})`
      );
    } else {
      this.patch({ profiles: next });
    }
  }

  toggleProfileMode(profileId: string): void {
    const target = this.state.profiles.find((p) => p.id === profileId);
    if (!target) return;
    if (!target.remoteAddress?.trim()) {
      this.showToast('Agrega primero una dirección remota (Tailscale/dominio) a este PC', true);
      return;
    }
    const nextMode: ConnectionMode = target.mode === 'remote' ? 'local' : 'remote';
    const next = this.state.profiles.map((p) =>
      p.id === profileId ? { ...p, mode: nextMode } : p
    );
    const updated = next.find((p) => p.id === profileId)!;
    this.persistProfiles(next, this.state.activeProfileId);
    if (profileId === this.state.activeProfileId) {
      this.patch({
        profiles: next,
        serverHost: resolveProfileAddress(updated),
      });
      this.connectProfile(updated);
      this.showToast(
        nextMode === 'remote' ? `Modo Remoto activado (${updated.remoteAddress})` : `Modo Casa Wi-Fi (${updated.address})`
      );
    } else {
      this.patch({ profiles: next });
    }
  }

  async pairProfileWithCode(
    profileId: string,
    code: string,
    deviceName = 'Android Mobile'
  ): Promise<boolean> {
    const target = this.state.profiles.find((p) => p.id === profileId);
    if (!target) return false;
    const cleanCode = code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      this.showToast('Ingresa un código válido de 6 dígitos', true);
      return false;
    }

    const baseUrl = buildHttpBaseUrl(resolveProfileAddress(target));
    try {
      const res = await fetch(`${baseUrl}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleanCode, deviceName }),
      });
      const data = (await res.json()) as { ok?: boolean; token?: string; error?: string };
      if (!res.ok || !data.ok || !data.token) {
        this.showToast(data.error || 'No se pudo vincular el dispositivo', true);
        return false;
      }

      const next = this.state.profiles.map((p) =>
        p.id === profileId ? { ...p, token: data.token } : p
      );
      const updated = next.find((p) => p.id === profileId)!;
      this.persistProfiles(next, updated.id);
      this.patch({
        profiles: next,
        activeProfileId: updated.id,
        serverHost: resolveProfileAddress(updated),
        settingsOpen: false,
        authNeeded: false,
      });
      this.connectProfile(updated);
      this.showToast(`🔒 Vinculado de forma segura a ${updated.name}`);
      return true;
    } catch {
      this.showToast('No se pudo contactar el PC para vincular. Revisa la IP/red.', true);
      return false;
    }
  }

  reconnectActiveProfile(): void {
    const active = this.getActiveProfile();
    if (!active) return;
    this.patch({ settingsOpen: false });
    this.connectProfile(active);
    this.showToast(`Reconectando a ${active.name}...`);
  }

  private loadWolRelayConfig(): WolRelayConfig {
    try {
      const raw = localStorage.getItem(STORAGE_WOL_RELAY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WolRelayConfig>;
        return {
          url: typeof parsed?.url === 'string' ? parsed.url : '',
          token: typeof parsed?.token === 'string' ? parsed.token : '',
        };
      }
    } catch {
      // ignore
    }
    return { url: '', token: '' };
  }

  setWolRelayConfig(url: string, token: string): void {
    const cleanUrl = url.trim().replace(/\/+$/, '');
    const cleanToken = token.trim();
    const next: WolRelayConfig = { url: cleanUrl, token: cleanToken };
    localStorage.setItem(STORAGE_WOL_RELAY_KEY, JSON.stringify(next));
    this.patch({ wolRelay: next });
    this.syncNativeRelayService();
    if (this.state.connectionStatus === 'connected') {
      void this.client.executeAction('cameras', 'configure_relay', {
        url: cleanUrl,
        token: cleanToken,
      });
    } else if (cleanUrl && cleanToken) {
      void this.pollDirectRelayCameras();
    }
    this.showToast(
      cleanUrl ? '⚡ Puente Proxmox 24/7 (WoL + Cámaras) guardado' : 'Puente Proxmox desactivado'
    );
  }

  private syncNativeRelayService(): void {
    const relayBase = buildWolRelayBaseUrl(this.state.wolRelay.url);
    const relayTok = this.state.wolRelay.token.trim();
    getNativeBridge()?.syncRelayBackgroundService?.(
      relayBase,
      relayTok,
      Boolean(relayBase && relayTok)
    );
  }

  private startDirectRelayPolling(): void {
    if (this.relayPollTimer) clearInterval(this.relayPollTimer);
    void this.pollDirectRelayCameras();
    this.relayPollTimer = setInterval(() => {
      void this.pollDirectRelayCameras();
    }, 4500);
  }

  async pollDirectRelayCameras(): Promise<void> {
    const base = buildWolRelayBaseUrl(this.state.wolRelay.url);
    const token = this.state.wolRelay.token.trim();
    if (!base || !token) return;
    // Also poll directly when PC is disconnected OR PC doesn't have cameras module synced yet
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const res = await fetch(`${base}/api/cameras/state`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        cameras?: CameraItem[];
        events?: CameraMotionEvent[];
        lastMotionNotification?: CameraMotionNotification | null;
      };
      if (!data.ok || !Array.isArray(data.cameras)) return;

      const camSt: CamerasState = {
        cameras: data.cameras,
        events: Array.isArray(data.events) ? data.events : [],
        lastMotionNotification: data.lastMotionNotification || null,
        armedCount: data.cameras.filter((c) => c.motionArmed).length,
        relayConnected: true,
        relayUrl: base,
        updatedAt: Date.now(),
      };

      let nextAlert = this.state.activeAlert;
      const mNotif = camSt.lastMotionNotification;
      if (mNotif?.id) {
        if (!this.lastSeenMotionId) {
          this.lastSeenMotionId = mNotif.id;
        } else if (mNotif.id !== this.lastSeenMotionId) {
          this.lastSeenMotionId = mNotif.id;
          nextAlert = {
            id: mNotif.id,
            conversationId: 'cameras',
            title: `Movimiento en ${mNotif.cameraName} (${mNotif.score}%)`,
            finishedAt: mNotif.detectedAt,
          };
          this.triggerCompletionAlert(
            `🚨 Movimiento detectado: ${mNotif.cameraName}`,
            `Cambio en escena: ${mNotif.score}% — Toca para ver cámara en vivo`
          );
        }
      }

      this.patch({
        moduleStates: {
          ...this.state.moduleStates,
          cameras: camSt,
        },
        activeAlert: nextAlert,
      });
    } catch {
      // Relay temporarily unreachable
    } finally {
      clearTimeout(timer);
    }
  }

  private async executeDirectRelayCameraAction(
    action: string,
    payload?: Record<string, unknown>
  ): Promise<ActionResult | null> {
    const base = buildWolRelayBaseUrl(this.state.wolRelay.url);
    const token = this.state.wolRelay.token.trim();
    if (!base || !token) return null;

    const endpointMap: Record<string, { path: string; method: 'GET' | 'POST'; body?: unknown; msg?: string }> = {
      refresh: { path: '/api/cameras/state', method: 'GET' },
      upsert_camera: {
        path: '/api/cameras/upsert',
        method: 'POST',
        body: payload || {},
        msg: `Cámara "${String(payload?.name || 'Cámara')}" guardada en Proxmox 24/7`,
      },
      delete_camera: {
        path: '/api/cameras/delete',
        method: 'POST',
        body: { id: payload?.id },
        msg: 'Cámara eliminada',
      },
      set_armed: {
        path: '/api/cameras/arm',
        method: 'POST',
        body: { id: payload?.id, armed: Boolean(payload?.armed) },
        msg: payload?.armed ? '🛡️ Sensor 24/7 armado en Proxmox' : 'Sensor desarmado',
      },
      set_all_armed: {
        path: '/api/cameras/arm',
        method: 'POST',
        body: { all: true, armed: Boolean(payload?.armed) },
        msg: payload?.armed ? '🛡️ Todas las cámaras armadas 24/7' : 'Cámaras desarmadas',
      },
      clear_events: {
        path: '/api/cameras/clear-events',
        method: 'POST',
        body: {},
        msg: 'Historial de movimiento limpiado',
      },
    };

    const spec = endpointMap[action];
    if (!spec) return null;

    try {
      const res = await fetch(`${base}${spec.path}`, {
        method: spec.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(spec.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(spec.body ? { body: JSON.stringify(spec.body) } : {}),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }
      await this.pollDirectRelayCameras();
      return { ok: true, message: spec.msg };
    } catch {
      return { ok: false, error: 'No se pudo conectar con el servidor Proxmox 24/7' };
    }
  }

  buildMotionSnapshotUrl(snapshotId: string): string {
    const base =
      buildWolRelayBaseUrl(this.state.wolRelay.url) || this.getCamerasState().relayUrl;
    const token = this.state.wolRelay.token.trim();
    if (!base || !token || !snapshotId) return '';
    return `${base}/api/cameras/snapshot?id=${encodeURIComponent(snapshotId)}&token=${encodeURIComponent(token)}`;
  }

  async testWolRelayConnection(): Promise<void> {
    const base = buildWolRelayBaseUrl(this.state.wolRelay.url);
    const token = this.state.wolRelay.token.trim();
    if (!base) {
      this.showToast('Ingresa primero la IP/URL del puente Proxmox (ej: 100.x.y.z:3031)', true);
      return;
    }
    try {
      const pingRes = await fetch(`${base}/api/ping`);
      const pingData = (await pingRes.json()) as { ok?: boolean; service?: string };
      if (!pingRes.ok || !pingData.ok) {
        this.showToast('El servidor respondió, pero no parece ser artag-wol-relay', true);
        return;
      }
      if (!token) {
        this.showToast('✓ Puente alcanzable, pero falta configurar el Token WoL', true);
        return;
      }
      const arpRes = await fetch(`${base}/api/arp`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (arpRes.status === 401) {
        this.showToast('Token WoL inválido (401 Unauthorized)', true);
        return;
      }
      const arpData = (await arpRes.json()) as { ok?: boolean; neighbors?: WolNeighbor[] };
      const count = arpData.neighbors?.length ?? 0;
      this.showToast(`✓ Puente Proxmox listo (${count} equipos vistos en red local)`);
    } catch {
      this.showToast('No se pudo conectar al puente Proxmox. Verifica Tailscale/IP.', true);
    }
  }

  async discoverRelayNeighbors(): Promise<WolNeighbor[]> {
    const base = buildWolRelayBaseUrl(this.state.wolRelay.url);
    const token = this.state.wolRelay.token.trim();
    if (!base || !token) return [];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const res = await fetch(`${base}/api/arp`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { ok?: boolean; neighbors?: WolNeighbor[] };
      return Array.isArray(data.neighbors) ? data.neighbors : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  setProfileMacAddress(profileId: string, macRaw: string): void {
    const target = this.state.profiles.find((p) => p.id === profileId);
    if (!target) return;
    const trimmed = macRaw.trim();
    let cleanMac: string | undefined;
    if (trimmed) {
      const normalized = normalizeMacAddress(trimmed);
      if (!normalized) {
        this.showToast('MAC inválida. Usa formato AA:BB:CC:DD:EE:FF o AA-BB-CC-DD-EE-FF', true);
        return;
      }
      cleanMac = normalized;
    }
    const next = this.state.profiles.map((p) =>
      p.id === profileId ? { ...p, macAddress: cleanMac } : p
    );
    this.persistProfiles(next, this.state.activeProfileId);
    this.patch({ profiles: next });
    this.showToast(
      cleanMac
        ? `⚡ MAC Ethernet guardada para ${target.name} (${cleanMac})`
        : `MAC eliminada de ${target.name}`
    );
  }

  async wakeProfilePc(profileId: string): Promise<void> {
    const target = this.state.profiles.find((p) => p.id === profileId);
    if (!target) return;
    if (!target.macAddress) {
      this.showToast(`Configura primero la MAC Ethernet de "${target.name}" en Ajustes`, true);
      return;
    }
    this.haptic();
    const localSent = Boolean(getNativeBridge()?.sendLocalWol?.(target.macAddress));
    const relayBase = buildWolRelayBaseUrl(this.state.wolRelay.url);
    const relayToken = this.state.wolRelay.token.trim();

    let relaySent = false;
    let relayError = '';
    if (relayBase && relayToken) {
      try {
        const res = await fetch(`${relayBase}/api/wol`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${relayToken}`,
          },
          body: JSON.stringify({ mac: target.macAddress }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (res.ok && data.ok) {
          relaySent = true;
        } else {
          relayError = data.error || `HTTP ${res.status}`;
        }
      } catch {
        relayError = 'sin conexión al puente Proxmox';
      }
    }

    if (relaySent) {
      this.showToast(`⚡ Encendiendo ${target.name} vía Proxmox — esperando Windows (~30s)...`);
    } else if (localSent && !relayBase) {
      this.showToast(`⚡ Señal Wake-on-LAN Wi-Fi enviada a ${target.name}...`);
    } else if (localSent && relayError) {
      this.showToast(`⚡ Señal Wi-Fi enviada (Proxmox: ${relayError})`, true);
    } else {
      this.showToast(
        relayError
          ? `No se pudo enviar señal WoL (${relayError})`
          : 'Configura el Puente Wake-on-LAN Proxmox en Ajustes para encender desde fuera de casa',
        true
      );
      return;
    }

    for (const delayMs of [10000, 20000, 32000, 45000]) {
      setTimeout(() => {
        if (
          this.state.activeProfileId === profileId &&
          this.state.connectionStatus !== 'connected'
        ) {
          this.client.reconnectNow();
        }
      }, delayMs);
    }
  }

  addProfile(
    name: string,
    address: string,
    remoteAddress?: string,
    tokenOrCode?: string,
    macAddress?: string
  ): void {
    const cleanAddr = normalizeServerAddress(address);
    const cleanRemote = remoteAddress?.trim() ? normalizeServerAddress(remoteAddress) : undefined;
    const cleanMac = macAddress?.trim() ? normalizeMacAddress(macAddress) || undefined : undefined;
    const cleanName = name.trim() || cleanAddr;
    if (!cleanAddr) return;

    const rawSecret = tokenOrCode?.trim() || '';
    const isSixDigitCode = /^\d{6}$/.test(rawSecret);

    const newProfile: ServerProfile = {
      id: `pc_${Date.now()}`,
      name: cleanName,
      address: cleanAddr,
      remoteAddress: cleanRemote,
      macAddress: cleanMac,
      mode: cleanRemote ? 'remote' : 'local',
      token: !isSixDigitCode && rawSecret ? rawSecret : undefined,
    };

    const next = [...this.state.profiles, newProfile];
    this.persistProfiles(next, newProfile.id);
    this.patch({
      profiles: next,
      activeProfileId: newProfile.id,
      serverHost: resolveProfileAddress(newProfile),
      activeView: 'home',
      telemetry: null,
      settingsOpen: false,
    });

    if (isSixDigitCode) {
      const deviceName = /Mobile|Android/i.test(navigator.userAgent)
        ? 'Android Mobile'
        : 'Tablet Deck';
      void this.pairProfileWithCode(newProfile.id, rawSecret, deviceName);
      return;
    }

    this.connectProfile(newProfile);
    this.showToast(`Guardado y conectando a ${newProfile.name}`);
  }

  deleteProfile(profileId: string): void {
    if (this.state.profiles.length <= 1) {
      this.showToast('Debes mantener al menos un PC configurado', true);
      return;
    }
    const next = this.state.profiles.filter((p) => p.id !== profileId);
    const nextActive =
      this.state.activeProfileId === profileId ? next[0] : this.getActiveProfile() || next[0];

    this.persistProfiles(next, nextActive.id);
    this.patch({
      profiles: next,
      activeProfileId: nextActive.id,
      serverHost: nextActive.address,
    });
    if (this.state.activeProfileId === profileId) {
      this.client.connect(nextActive.address, nextActive.token);
    }
    this.showToast('PC eliminado de la lista');
  }

  setSettingsOpen(open: boolean): void {
    this.patch({ settingsOpen: open });
  }

  goHome(): void {
    this.patch({ activeView: 'home' });
  }

  openMoonlightStream(): void {
    this.haptic();
    const bridge = getNativeBridge();
    if (bridge?.openAndroidApp) {
      const opened = bridge.openAndroidApp('com.limelight');
      if (opened) {
        this.showToast('📱 Abriendo Moonlight para jugar en este dispositivo...');
      } else {
        this.showToast('Instala "Moonlight Game Streaming" desde Google Play primero', true);
      }
      return;
    }
    this.showToast('Disponible en la app Android (instala Moonlight Game Streaming)', true);
  }

  async openModule(moduleId: string): Promise<void> {
    this.haptic();
    this.patch({ activeView: moduleId });

    if (moduleId === 'cameras' && this.state.wolRelay.url && this.state.wolRelay.token) {
      void this.pollDirectRelayCameras();
      if (this.state.connectionStatus !== 'connected') {
        return;
      }
    }

    if (this.state.connectionStatus !== 'connected') {
      this.showToast('PC desconectado. Revisa el perfil en Ajustes.', true);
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
    } else if (moduleId !== 'cameras') {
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
    if (
      moduleId === 'cameras' &&
      action !== 'open_in_pc_browser' &&
      this.state.wolRelay.url &&
      this.state.wolRelay.token
    ) {
      const directRes = await this.executeDirectRelayCameraAction(action, payload);
      if (directRes) {
        // Also keep connected PC synced if online
        if (this.state.connectionStatus === 'connected') {
          void this.client.executeAction('cameras', 'refresh').catch(() => {});
        }
        if (!silent) {
          if (directRes.ok && directRes.message) this.showToast(directRes.message);
          else if (!directRes.ok) this.showToast(directRes.error || 'Error en cámara', true);
        }
        return directRes;
      }
    }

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

  /**
   * Ejecuta una acción sin toast ni vibración (p. ej. eventos continuos de
   * arrastre del escritorio remoto). Devuelve el resultado para poder mostrar
   * el error en la vista que lo solicitó.
   */
  async triggerActionQuiet(
    moduleId: string,
    action: string,
    payload?: Record<string, unknown>
  ): Promise<ActionResult> {
    if (this.state.connectionStatus !== 'connected') {
      return { ok: false, error: 'Sin conexión con el PC' };
    }
    return this.client.executeAction(moduleId, action, payload);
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
