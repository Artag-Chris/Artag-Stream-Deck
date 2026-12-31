import {
  INITIAL_AGENTS_STATE,
  INITIAL_CAMERAS_STATE,
  INITIAL_DEVICES_STATE,
  INITIAL_MACROS_STATE,
  INITIAL_OBS_STATE,
  INITIAL_RECOMP_STATE,
  INITIAL_SHARE_STATE,
  INITIAL_STEAM_STATE,
  INITIAL_SYSTEM_STATE,
  INITIAL_YOUTUBE_STATE,
  type ActionResult,
  type AgentHarnessConfigValue,
  type AgentHarnessStatus,
  type AgentPendingRequest,
  type AgentRequestOption,
  type AgentsState,
  type CamerasState,
  type DevicesState,
  type MacrosState,
  type ModuleDescriptor,
  type ObsState,
  type RecompState,
  type ShareState,
  type SteamState,
  type SystemState,
  type YouTubeState,
} from '@artag/contracts';
import type { DeckClientPort } from '../domain/DeckClientPort';
import { AlertsCoordinator } from './store/alertsCoordinator';
import { playCompletionAlert } from './store/audioAlert';
import { DEFAULT_MODULES, normalizeIncomingModules } from './store/defaultModules';
import { DeviceCommandsCoordinator } from './store/deviceCommands';
import { loadPromptOutbox, persistPromptOutbox } from './store/promptOutbox';
import {
  checkProfileAuthStatus,
  pairProfileRequest,
  sendRelayWolRequest,
} from './store/profileActions';
import {
  executeDirectRelayCameraAction,
  fetchDirectRelayCameras,
  fetchRelayNeighbors,
  loadWolRelayConfig,
  persistWolRelayConfig,
  syncNativeRelayService,
  testWolRelay,
} from './store/relayCoordinator';
import {
  STORAGE_ACTIVE_ID_KEY,
  STORAGE_MODULE_ORDER_KEY,
  STORAGE_PROFILES_KEY,
  STORAGE_SOUND_ALERTS_KEY,
  loadProfiles,
} from './store/storage';
import {
  buildHttpBaseUrl,
  buildWolRelayBaseUrl,
  getNativeBridge,
  normalizeMacAddress,
  normalizeServerAddress,
  resolveProfileAddress,
} from './store/urlUtils';
import type {
  ActiveAlert,
  AppState,
  ArtagNativeBridge,
  ConnectionMode,
  Listener,
  QueuedPrompt,
  ServerProfile,
  WolNeighbor,
  WolRelayConfig,
} from './store/types';

export type {
  ActiveAlert,
  AppState,
  ArtagNativeBridge,
  ConnectionMode,
  QueuedPrompt,
  ServerProfile,
  WolNeighbor,
  WolRelayConfig,
};
export {
  buildHttpBaseUrl,
  buildWolRelayBaseUrl,
  getNativeBridge,
  normalizeMacAddress,
  normalizeServerAddress,
  resolveProfileAddress,
};

export class AppStore {
  private state: AppState;
  private readonly listeners = new Set<Listener>();
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastCounter = 0;
  private queuedAlerts: ActiveAlert[] = [];
  private readonly alerts = new AlertsCoordinator();
  private relayPollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly handledPromptIds = new Set<string>();
  private readonly seenAgentNotifIds = new Set<string>();
  private readonly seenAgentRequestKeys = new Set<string>();
  private readonly deviceCommands = new DeviceCommandsCoordinator();
  private agentStateSeeded = false;
  private agentsDirectOpen = false;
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
      modules: DEFAULT_MODULES,
      moduleStates: {
        youtube: { ...INITIAL_YOUTUBE_STATE },
        steam: { ...INITIAL_STEAM_STATE },
        recomp: { ...INITIAL_RECOMP_STATE },
        system: { ...INITIAL_SYSTEM_STATE },
        agents: { ...INITIAL_AGENTS_STATE },
        cameras: { ...INITIAL_CAMERAS_STATE },
        macros: { ...INITIAL_MACROS_STATE },
        obs: { ...INITIAL_OBS_STATE },
        share: { ...INITIAL_SHARE_STATE },
      },
      telemetry: null,
      toast: null,
      settingsOpen: false,
      soundAlertsEnabled: localStorage.getItem(STORAGE_SOUND_ALERTS_KEY) !== 'false',
      activeAlert: null,
      activePendingPrompt: null,
      promptOutbox: loadPromptOutbox(),
      wolRelay: loadWolRelayConfig(),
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
        const normalizedModules = normalizeIncomingModules(msg.modules);
        const incomingModules = normalizedModules.some((m) => m.id === 'cameras')
          ? normalizedModules
          : [...normalizedModules, DEFAULT_MODULES[3]];

        const requestedView =
          this.state.activeView === 'antigravity' ? 'agents' : this.state.activeView;
        const activeViewValid =
          requestedView === 'home' ||
          requestedView === 'games' ||
          incomingModules.some((m) => m.id === requestedView);

        const rawStates = (msg.states || {}) as Record<string, unknown>;
        const initialAgentsState = (rawStates.agents ||
          rawStates.antigravity ||
          INITIAL_AGENTS_STATE) as AgentsState;
        this.seedAgentTracking(initialAgentsState);

        this.alerts.seedInitial(
          msg.states.steam as SteamState | undefined,
          rawStates.cameras as CamerasState | undefined,
          msg.states.devices as DevicesState | undefined
        );

        this.patch({
          modules: incomingModules,
          activeView: activeViewValid ? requestedView : 'home',
          moduleStates: {
            youtube: { ...INITIAL_YOUTUBE_STATE },
            steam: { ...INITIAL_STEAM_STATE },
            recomp: { ...INITIAL_RECOMP_STATE },
            system: { ...INITIAL_SYSTEM_STATE },
            cameras: { ...INITIAL_CAMERAS_STATE },
            macros: { ...INITIAL_MACROS_STATE },
            obs: { ...INITIAL_OBS_STATE },
            share: { ...INITIAL_SHARE_STATE },
            ...rawStates,
            agents: initialAgentsState,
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
        this.handleModuleStateMessage(msg.moduleId, msg.state);
      } else if (msg.type === 'modules:list:result') {
        this.patch({ modules: normalizeIncomingModules(msg.modules) });
      }
    });
  }

  private handleModuleStateMessage(moduleId: string, state: unknown): void {
    const canonicalId = moduleId === 'antigravity' ? 'agents' : moduleId;
    const nextStates = { ...this.state.moduleStates, [canonicalId]: state };
    let nextAlert = this.state.activeAlert;
    let nextPrompt = this.state.activePendingPrompt;

    if (canonicalId === 'agents') {
      const ag = (state || INITIAL_AGENTS_STATE) as AgentsState;
      if (!this.agentStateSeeded) this.seedAgentTracking(ag);

      for (const n of Array.isArray(ag.notifications) ? ag.notifications : []) {
        if (!n?.id || this.seenAgentNotifIds.has(n.id)) continue;
        this.seenAgentNotifIds.add(n.id);
        this.triggerCompletionAlert(
          n.title,
          n.detail || 'Toca para abrir Artag Stream Deck y ver el resultado.'
        );
        const alert: ActiveAlert = {
          id: n.id,
          conversationId: n.conversationId,
          harnessId: n.harnessId,
          harnessName: n.harnessName,
          title: n.title,
          detail: n.detail,
          finishedAt: n.finishedAt,
        };
        if (!nextAlert && this.queuedAlerts.length === 0) nextAlert = alert;
        else this.queuedAlerts.push(alert);
      }

      const requests = Array.isArray(ag.pendingRequests) ? ag.pendingRequests : [];
      for (const req of requests) {
        if (!req?.id) continue;
        const key = this.promptKey(req);
        if (this.seenAgentRequestKeys.has(key)) continue;
        this.seenAgentRequestKeys.add(key);
        if (this.handledPromptIds.has(key)) continue;
        this.triggerCompletionAlert(
          `${req.title || `${req.harnessName || 'Agente'} necesita tu respuesta`}`,
          req.detail || 'Toca para elegir una opción en Artag Stream Deck'
        );
      }

      if (nextPrompt) {
        const key = this.promptKey(nextPrompt);
        const stillPending = requests.some((r) => this.promptKey(r) === key);
        if (this.handledPromptIds.has(key) || !stillPending) nextPrompt = null;
      }
      if (!nextPrompt) nextPrompt = this.nextAvailablePending(ag);
    } else if (moduleId === 'steam') {
      nextAlert = this.alerts.handleSteamState(
        state as SteamState,
        nextAlert,
        (t, d) => this.triggerCompletionAlert(t, d)
      );
    } else if (moduleId === 'cameras') {
      nextAlert = this.alerts.handleCamerasState(
        state as CamerasState,
        nextAlert,
        (t, d) => this.triggerCompletionAlert(t, d)
      );
    } else if (moduleId === 'devices') {
      const devSt = state as DevicesState;
      nextAlert = this.alerts.handleDevicesState(
        devSt,
        nextAlert,
        (t, d) => this.triggerCompletionAlert(t, d)
      );
      this.deviceCommands.executePendingCommands(
        devSt?.pendingCommands || [],
        (mod, act, payload) => this.triggerAction(mod, act, payload),
        () => {
          void this.reportLocalDevices();
        }
      );
    }

    this.patch({
      moduleStates: nextStates,
      activeAlert: nextAlert,
      activePendingPrompt: nextPrompt,
    });
  }

  start(): void {
    const active = this.getActiveProfile();
    if (active) this.connectProfile(active);
    syncNativeRelayService(this.state.wolRelay);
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
    const check = await checkProfileAuthStatus(httpBase, token);
    if (check.status === 'needs_auth' && this.state.activeProfileId === profileId) {
      this.client.disconnect();
      this.patch({ authNeeded: true });
      return;
    }
    if (check.status === 'unauthorized' && this.state.activeProfileId === profileId) {
      const next = this.state.profiles.map((p) =>
        p.id === profileId ? { ...p, token: undefined } : p
      );
      this.persistProfiles(next, this.state.activeProfileId);
      this.client.disconnect();
      this.patch({ profiles: next, authNeeded: true });
      this.showToast('Falta vincular este dispositivo con un código de 6 dígitos del PC', true);
    }
  }

  getState(): AppState {
    return this.state;
  }

  getActiveProfile(): ServerProfile | undefined {
    return this.state.profiles.find((p) => p.id === this.state.activeProfileId);
  }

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

  getAgentsState(): AgentsState {
    return (
      (this.state.moduleStates.agents as AgentsState) ||
      (this.state.moduleStates.antigravity as AgentsState) ||
      INITIAL_AGENTS_STATE
    );
  }

  getAntigravityState(): AgentsState {
    return this.getAgentsState();
  }

  getHarnessStatus(harnessId: string): AgentHarnessStatus | undefined {
    return this.getAgentsState().harnesses.find((h) => h.id === harnessId);
  }

  private promptKey(req: { id: string; harnessId?: string }): string {
    return `${req.harnessId || 'unknown'}:${req.id}`;
  }

  private seedAgentTracking(ag: AgentsState): void {
    this.agentStateSeeded = true;
    this.seenAgentNotifIds.clear();
    for (const n of ag.notifications || []) {
      if (n?.id) this.seenAgentNotifIds.add(n.id);
    }
    this.seenAgentRequestKeys.clear();
    for (const r of ag.pendingRequests || []) {
      if (r?.id) this.seenAgentRequestKeys.add(this.promptKey(r));
    }
  }

  private nextAvailablePending(ag: AgentsState | undefined): AgentPendingRequest | null {
    if (!ag) return null;
    for (const req of ag.pendingRequests || []) {
      if (!req?.id) continue;
      if (!this.handledPromptIds.has(this.promptKey(req))) return req;
    }
    return null;
  }

  async updateHarnessConfig(
    harnessId: string,
    patch: Record<string, AgentHarnessConfigValue | string>
  ): Promise<ActionResult> {
    return this.triggerAction('agents', 'update_harness_config', { harnessId, patch });
  }

  getCamerasState(): CamerasState {
    return (this.state.moduleStates.cameras as CamerasState) || INITIAL_CAMERAS_STATE;
  }

  getMacrosState(): MacrosState {
    return (this.state.moduleStates.macros as MacrosState) || INITIAL_MACROS_STATE;
  }

  getObsState(): ObsState {
    return (this.state.moduleStates.obs as ObsState) || INITIAL_OBS_STATE;
  }

  getShareState(): ShareState {
    return (this.state.moduleStates.share as ShareState) || INITIAL_SHARE_STATE;
  }

  getDevicesState(): DevicesState {
    return (this.state.moduleStates.devices as DevicesState) || INITIAL_DEVICES_STATE;
  }

  getLocalHostId(): string | null {
    return this.deviceCommands.getLocalHostId();
  }

  async reportLocalDevices(): Promise<void> {
    await this.deviceCommands.reportLocalDevices(
      this.state.connectionStatus === 'connected',
      (mod, act, payload) => this.triggerAction(mod, act, payload)
    );
  }

  getActiveHttpEndpoint(): { baseUrl: string; token: string } | null {
    const prof = this.getActiveProfile();
    if (!prof) return null;
    return {
      baseUrl: buildHttpBaseUrl(resolveProfileAddress(prof)),
      token: prof.token || '',
    };
  }

  enqueueAgentPrompt(prompt: string, harnessId?: string, conversationId?: string): void {
    const clean = prompt.trim();
    if (!clean) return;
    this.haptic();
    const targetHarness =
      harnessId?.trim() || this.getAgentsState().activeHarnessId || 'antigravity';
    const item: QueuedPrompt = {
      clientMsgId: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      prompt: clean,
      createdAt: Date.now(),
      attempts: 0,
      harnessId: targetHarness,
      ...(conversationId?.trim() ? { conversationId: conversationId.trim() } : {}),
    };
    const next = [...this.state.promptOutbox, item];
    persistPromptOutbox(next);
    this.patch({ promptOutbox: next });

    if (this.state.connectionStatus !== 'connected') {
      this.showToast(`En cola (${next.length}) — se enviará en orden al reconectar`);
      return;
    }
    void this.flushPromptOutbox();
  }

  enqueueAntigravityPrompt(prompt: string, conversationId?: string): void {
    this.enqueueAgentPrompt(prompt, 'antigravity', conversationId);
  }

  removeOutboxPrompt(clientMsgId: string): void {
    const next = this.state.promptOutbox.filter((item) => item.clientMsgId !== clientMsgId);
    persistPromptOutbox(next);
    this.patch({ promptOutbox: next });
    this.showToast('Prompt eliminado de la cola');
  }

  retryOutboxPrompts(): void {
    if (this.state.promptOutbox.length === 0) return;
    void this.flushPromptOutbox();
    this.showToast('Reintentando cola de prompts...');
  }

  async flushPromptOutbox(): Promise<void> {
    if (this.flushingOutbox || this.state.connectionStatus !== 'connected') return;
    if (this.state.promptOutbox.length === 0) return;

    this.flushingOutbox = true;
    if (this.outboxRetryTimer) {
      clearTimeout(this.outboxRetryTimer);
      this.outboxRetryTimer = null;
    }

    try {
      while (this.state.promptOutbox.length > 0 && this.state.connectionStatus === 'connected') {
        const current = this.state.promptOutbox[0];
        const res = await this.client.executeAction('agents', 'send_to_active_window', {
          harnessId: current.harnessId || 'antigravity',
          ...(current.conversationId ? { conversationId: current.conversationId } : {}),
          prompt: current.prompt,
          clientMsgId: current.clientMsgId,
        });

        if (res.ok) {
          const remaining = this.state.promptOutbox.slice(1);
          persistPromptOutbox(remaining);
          this.patch({ promptOutbox: remaining });
          this.showToast(
            remaining.length > 0
              ? `Entregado (${remaining.length} más en cola...)`
              : 'Prompt recibido en tu PC'
          );
        } else {
          const nextAttempts = (current.attempts || 0) + 1;
          const reason = res.error ? `: ${res.error.slice(0, 80)}` : '';
          if (nextAttempts >= 3) {
            const remaining = this.state.promptOutbox.slice(1);
            persistPromptOutbox(remaining);
            this.patch({ promptOutbox: remaining });
            this.showToast(`Prompt descartado tras 3 intentos${reason}`, true);
            continue;
          }
          const updated = this.state.promptOutbox.map((it, idx) =>
            idx === 0 ? { ...it, attempts: nextAttempts } : it
          );
          persistPromptOutbox(updated);
          this.patch({ promptOutbox: updated });
          this.showToast(`Reintentando (${nextAttempts}/3)${reason}`, true);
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
      // ignore invalid localStorage data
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
    const current = this.state.activeAlert;
    const next = this.queuedAlerts.shift() || null;
    this.patch({ activeAlert: next });
    if (!current) return;
    if (current.conversationId === 'steam') {
      this.triggerAction('steam', 'dismiss_download_notification', undefined, true).catch(() => {});
    } else if (current.conversationId !== 'cameras') {
      this.triggerAction(
        'agents',
        'dismiss_notification',
        { id: current.id, ...(current.harnessId ? { harnessId: current.harnessId } : {}) },
        true
      ).catch(() => {});
    }
  }

  dismissPendingPrompt(): void {
    const prompt = this.state.activePendingPrompt;
    if (prompt) {
      const key = this.promptKey(prompt);
      this.handledPromptIds.add(key);
      this.triggerAction(
        'agents',
        'dismiss_pending_request',
        { harnessId: prompt.harnessId, requestId: prompt.id, id: prompt.id },
        true
      ).catch(() => {});
    }
    this.patch({
      activePendingPrompt: prompt
        ? this.nextAvailablePending(this.getAgentsState())
        : this.state.activePendingPrompt,
    });
  }

  isPromptHandled(promptId: string, harnessId?: string): boolean {
    if (harnessId) return this.handledPromptIds.has(`${harnessId}:${promptId}`);
    if (this.handledPromptIds.has(promptId)) return true;
    for (const key of this.handledPromptIds) {
      if (key.endsWith(`:${promptId}`)) return true;
    }
    return false;
  }

  async respondPendingPrompt(
    option: AgentRequestOption,
    explicitPromptId?: string,
    explicitHarnessId?: string
  ): Promise<void> {
    const ag = this.getAgentsState();
    let prompt = this.state.activePendingPrompt;
    if (explicitPromptId && prompt?.id !== explicitPromptId) {
      prompt =
        ag.pendingRequests.find(
          (r) =>
            r.id === explicitPromptId &&
            (!explicitHarnessId || r.harnessId === explicitHarnessId)
        ) || prompt;
    }
    if (!prompt) return;
    if (
      explicitPromptId &&
      (prompt.id !== explicitPromptId ||
        (explicitHarnessId && prompt.harnessId !== explicitHarnessId))
    ) {
      return;
    }
    const key = this.promptKey(prompt);
    if (this.handledPromptIds.has(key)) {
      this.showToast('Este comando ya fue ejecutado');
      return;
    }
    this.handledPromptIds.add(key);
    this.patch({ activePendingPrompt: this.nextAvailablePending(ag) });
    await this.triggerAction('agents', 'respond_pending_request', {
      harnessId: prompt.harnessId,
      requestId: prompt.id,
      promptId: prompt.id,
      id: prompt.id,
      kind: option.kind,
      value: option.value,
      optionId: option.id,
      fieldKey: option.fieldKey,
      ...(option.multi !== undefined ? { multi: option.multi } : {}),
    });
  }

  private triggerCompletionAlert(title?: string, summary?: string): void {
    playCompletionAlert(this.state.soundAlertsEnabled, title, summary);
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
      this.patch({ profiles: next, serverHost: resolveProfileAddress(updated) });
      this.connectProfile(updated);
      this.showToast(
        cleanRemote
          ? `Conectando por IP Remota (${cleanRemote}) usando tu vinculación actual`
          : `Volviendo a IP Local (${updated.address})`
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
      this.patch({ profiles: next, serverHost: resolveProfileAddress(updated) });
      this.connectProfile(updated);
      this.showToast(
        nextMode === 'remote'
          ? `Modo Remoto activado (${updated.remoteAddress})`
          : `Modo Casa Wi-Fi (${updated.address})`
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
    const res = await pairProfileRequest(target, code, deviceName);
    if (!res.ok) {
      this.showToast(res.error, true);
      return false;
    }

    const next = this.state.profiles.map((p) =>
      p.id === profileId ? { ...p, token: res.token } : p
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
    this.showToast(`Vinculado de forma segura a ${updated.name}`);
    return true;
  }

  reconnectActiveProfile(): void {
    const active = this.getActiveProfile();
    if (!active) return;
    this.patch({ settingsOpen: false });
    this.connectProfile(active);
    this.showToast(`Reconectando a ${active.name}...`);
  }

  setWolRelayConfig(url: string, token: string): void {
    const cleanUrl = url.trim().replace(/\/+$/, '');
    const cleanToken = token.trim();
    const next: WolRelayConfig = { url: cleanUrl, token: cleanToken };
    persistWolRelayConfig(next);
    this.patch({ wolRelay: next });
    syncNativeRelayService(next);
    if (this.state.connectionStatus === 'connected') {
      void this.client.executeAction('cameras', 'configure_relay', {
        url: cleanUrl,
        token: cleanToken,
      });
    } else if (cleanUrl && cleanToken) {
      void this.pollDirectRelayCameras();
    }
    this.showToast(
      cleanUrl ? 'Puente Proxmox 24/7 (WoL + Cámaras) guardado' : 'Puente Proxmox desactivado'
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
    const camSt = await fetchDirectRelayCameras(this.state.wolRelay);
    if (!camSt) return;
    const nextAlert = this.alerts.handleCamerasState(
      camSt,
      this.state.activeAlert,
      (t, d) => this.triggerCompletionAlert(t, d)
    );
    const prevCam = this.state.moduleStates.cameras as CamerasState | undefined;
    const mergedCam: CamerasState = {
      ...camSt,
      remoteNodes: prevCam?.remoteNodes ?? [],
    };
    this.patch({
      moduleStates: { ...this.state.moduleStates, cameras: mergedCam },
      activeAlert: nextAlert,
    });
  }

  buildMotionSnapshotUrl(snapshotId: string): string {
    const base =
      buildWolRelayBaseUrl(this.state.wolRelay.url) || this.getCamerasState().relayUrl;
    const token = this.state.wolRelay.token.trim();
    if (!base || !token || !snapshotId) return '';
    return `${base}/api/cameras/snapshot?id=${encodeURIComponent(snapshotId)}&token=${encodeURIComponent(token)}`;
  }

  async testWolRelayConnection(): Promise<void> {
    const result = await testWolRelay(this.state.wolRelay);
    this.showToast(result.message, result.isError);
  }

  async discoverRelayNeighbors(): Promise<WolNeighbor[]> {
    return fetchRelayNeighbors(this.state.wolRelay);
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
        ? `MAC Ethernet guardada para ${target.name} (${cleanMac})`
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
    const relay = await sendRelayWolRequest(
      this.state.wolRelay.url,
      this.state.wolRelay.token,
      target.macAddress
    );

    if (relay.sent) {
      this.showToast(`Encendiendo ${target.name} vía Proxmox — esperando Windows (~30s)...`);
    } else if (localSent && !relay.hasRelay) {
      this.showToast(`Señal Wake-on-LAN Wi-Fi enviada a ${target.name}...`);
    } else if (localSent && relay.error) {
      this.showToast(`Señal Wi-Fi enviada (Proxmox: ${relay.error})`, true);
    } else {
      this.showToast(
        relay.error
          ? `No se pudo enviar señal WoL (${relay.error})`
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
        this.showToast('Abriendo Moonlight para jugar en este dispositivo...');
      } else {
        this.showToast('Instala "Moonlight Game Streaming" desde Google Play primero', true);
      }
      return;
    }
    this.showToast('Disponible en la app Android (instala Moonlight Game Streaming)', true);
  }

  async openModule(moduleId: string): Promise<void> {
    const canonicalId = moduleId === 'antigravity' ? 'agents' : moduleId;
    if (canonicalId === 'agents') this.agentsDirectOpen = false;
    this.haptic();
    this.patch({ activeView: canonicalId });

    // Local selector hub; individual game launchers call syncModuleOpen() when chosen.
    if (canonicalId === 'games') return;

    if (canonicalId === 'cameras' && this.state.wolRelay.url && this.state.wolRelay.token) {
      void this.pollDirectRelayCameras();
      if (this.state.connectionStatus !== 'connected') return;
    }

    if (this.state.connectionStatus !== 'connected') {
      this.showToast('PC desconectado. Revisa el perfil en Ajustes.', true);
      return;
    }

    const { result, state } = await this.client.openModule(canonicalId);
    if (state) {
      this.patch({ moduleStates: { ...this.state.moduleStates, [canonicalId]: state } });
    }
    if (result.ok) {
      if (result.message) this.showToast(result.message);
    } else if (moduleId !== 'cameras') {
      this.showToast(result.error || 'Error abriendo módulo', true);
    }
  }

  async syncModuleOpen(moduleId: string): Promise<void> {
    if (this.state.connectionStatus !== 'connected') {
      this.showToast('PC desconectado. Revisa el perfil en Ajustes.', true);
      return;
    }
    const { result, state } = await this.client.openModule(moduleId);
    if (state) {
      this.patch({ moduleStates: { ...this.state.moduleStates, [moduleId]: state } });
    }
    if (result.ok) {
      if (result.message) this.showToast(result.message);
    } else {
      this.showToast(result.error || 'Error abriendo módulo', true);
    }
  }

  consumeAgentsDirectOpen(): boolean {
    const value = this.agentsDirectOpen;
    this.agentsDirectOpen = false;
    return value;
  }

  async openAgentsHarness(harnessId: string, conversationId?: string): Promise<void> {
    this.haptic();
    this.agentsDirectOpen = true;
    const cleanHarness = (harnessId || this.getAgentsState().activeHarnessId || 'antigravity').trim();
    const ag = this.getAgentsState();
    const switching = ag.activeHarnessId !== cleanHarness;
    this.patch({
      activeView: 'agents',
      moduleStates: {
        ...this.state.moduleStates,
        agents: {
          ...ag,
          activeHarnessId: cleanHarness,
          ...(switching
            ? { conversations: [], selectedConversationId: null, selectedMessages: [] }
            : {}),
        },
      },
    });

    if (this.state.connectionStatus !== 'connected') {
      this.showToast('PC desconectado. Revisa el perfil en Ajustes.', true);
      return;
    }

    try {
      const selected = await this.client.executeAction('agents', 'select_harness', {
        harnessId: cleanHarness,
        ...(conversationId ? { conversationId } : {}),
      });
      const { result, state } = await this.client.openModule('agents');
      if (state) {
        this.patch({ moduleStates: { ...this.state.moduleStates, agents: state } });
      }
      if (!result.ok) {
        this.showToast(result.error || 'Error abriendo Agentes IA', true);
      } else if (!selected.ok) {
        this.showToast(selected.error || 'No se pudo seleccionar el harness', true);
      } else if (result.message) {
        this.showToast(result.message);
      }
    } catch {
      this.showToast('No se pudo abrir Agentes IA en el PC', true);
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
      const directRes = await executeDirectRelayCameraAction(
        this.state.wolRelay,
        action,
        payload,
        () => this.pollDirectRelayCameras()
      );
      if (directRes) {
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
      if (res.ok && res.message) this.showToast(res.message);
      else if (!res.ok) this.showToast(res.error || 'Error ejecutando acción', true);
    }
    return res;
  }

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
    this.patch({ toast: { message, isError, id: ++this.toastCounter } });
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
