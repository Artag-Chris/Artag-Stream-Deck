import {
  AGENT_HARNESS_LABELS,
  INITIAL_AGENTS_STATE,
  type ActionResult,
  type AgentCompletionNotification,
  type AgentConversation,
  type AgentHarnessConfigField,
  type AgentHarnessConfigValue,
  type AgentHarnessStatus,
  type AgentMessage,
  type AgentModelOption,
  type AgentPendingRequest,
  type AgentRequestOption,
  type AgentRunState,
  type AgentTaskOutcome,
  type AgentsState,
  type ModuleDescriptor,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';
import type {
  AgentHarnessPort,
  AgentHarnessEvent,
  AgentRequestAnswer,
} from '../../../domain/ports/out/AgentHarnessPort.js';
import type { HarnessConfigPort, HarnessConfigSnapshot } from '../../../domain/ports/out/HarnessConfigPort.js';
import type { AgentAnnotationsPort } from '../../../domain/ports/out/AgentAnnotationsPort.js';

type AnnotationKey = 'pinned' | 'starred' | 'archived';

interface HarnessRuntime {
  adapter: AgentHarnessPort;
  available: boolean;
  mode: string;
  detail: string;
  checked: boolean;
  updatedAt: number;
  conversations: AgentConversation[];
  models: AgentModelOption[];
  agents: string[];
  selectedConversationId: string | null;
  selectedMessages: AgentMessage[];
  selectedMessagesFor: string | null;
  previousRunStates: Map<string, AgentRunState>;
  pendingOutcome: Map<string, AgentTaskOutcome>;
  optimisticRunningAt: Map<string, number>;
  pendingRequests: AgentPendingRequest[];
  dismissedRequestIds: Set<string>;
  handlingRequestIds: Set<string>;
  processedClientMsgIds: Set<string>;
  sendChain: Promise<void>;
  pollTimer: ReturnType<typeof setTimeout> | null;
  quickPollTimer: ReturnType<typeof setTimeout> | null;
  polling: Promise<void> | null;
  unsubscribeEvents: (() => void) | null;
}

export interface HarnessModuleOptions {
  enableAutoPoll?: boolean;
  /** Pausa entre envíos consecutivos al mismo harness (protege portapapeles/foco). */
  sendThrottleMs?: number;
}

const MAX_NOTIFICATIONS = 20;
const MAX_PENDING_REQUESTS_PER_HARNESS = 30;
const MAX_DISMISSED_IDS = 500;
const MAX_PROCESSED_MSG_IDS = 200;
const OPTIMISTIC_RUNNING_WINDOW_MS = 2500;
const RECONNECT_EXEMPT_KEYS = new Set(['model', 'agent', 'delivery', 'pollIntervalMs', 'enabled']);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return fallback;
}

function messageDedupeKey(harnessId: string, conversationId: string | undefined, clientMsgId: string): string {
  return `${harnessId}:${conversationId || ''}:${clientMsgId}`;
}

export class HarnessModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'agents',
    name: 'Agentes IA',
    subtitle: 'Antigravity y OpenCode: chat, permisos y alertas',
    icon: 'agents',
    accentColor: '#38bdf8',
    category: 'ai',
    capabilities: [
      'focus',
      'refresh',
      'select_conversation',
      'select_harness',
      'send_to_active_window',
      'create_prompt',
      'toggle_pin',
      'toggle_star',
      'archive',
      'dismiss_notification',
      'respond_pending_request',
      'respond_pending_prompt',
      'dismiss_pending_request',
      'dismiss_pending_prompt',
      'interrupt',
      'force_send',
      'set_model',
      'set_agent',
      'get_harness_config',
      'update_harness_config',
      'reload_harness',
    ],
    available: true,
  };

  private readonly runtimes = new Map<string, HarnessRuntime>();
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly notifications: AgentCompletionNotification[] = [];
  private readonly options: Required<HarnessModuleOptions>;
  private state: AgentsState;
  private activeHarnessId: string;
  private lastPublishedSig = '';
  private notifSeq = 0;
  private disposed = false;

  constructor(
    private readonly windowControl: WindowControlPort,
    harnessList: AgentHarnessPort[],
    private readonly config: HarnessConfigPort,
    private readonly annotations: AgentAnnotationsPort,
    options: HarnessModuleOptions = {}
  ) {
    this.options = {
      enableAutoPoll: options.enableAutoPoll !== false,
      sendThrottleMs: options.sendThrottleMs ?? 350,
    };

    for (const adapter of harnessList) {
      const runtime = this.createRuntime(adapter);
      this.runtimes.set(adapter.id, runtime);
    }

    this.activeHarnessId = harnessList[0]?.id || 'antigravity';
    this.state = this.buildState();

    if (this.options.enableAutoPoll) {
      for (const runtime of this.runtimes.values()) {
        const adapter = runtime.adapter;
        if (typeof adapter.subscribeEvents === 'function') {
          try {
            runtime.unsubscribeEvents = adapter.subscribeEvents((ev) =>
              this.onHarnessEvent(adapter.id, ev)
            );
          } catch {
            runtime.unsubscribeEvents = null;
          }
        }
        this.schedulePoll(runtime, 0);
      }
    }
  }

  private createRuntime(adapter: AgentHarnessPort): HarnessRuntime {
    return {
      adapter,
      available: false,
      mode: 'checking',
      detail: 'Verificando...',
      checked: false,
      updatedAt: 0,
      conversations: [],
      models: [],
      agents: [],
      selectedConversationId: null,
      selectedMessages: [],
      selectedMessagesFor: null,
      previousRunStates: new Map(),
      pendingOutcome: new Map(),
      optimisticRunningAt: new Map(),
      pendingRequests: [],
      dismissedRequestIds: new Set(),
      handlingRequestIds: new Set(),
      processedClientMsgIds: new Set(),
      sendChain: Promise.resolve(),
      pollTimer: null,
      quickPollTimer: null,
      polling: null,
      unsubscribeEvents: null,
    };
  }

  // ---------------------------------------------------------------------------
  // DeckModulePort
  // ---------------------------------------------------------------------------

  getState(): AgentsState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const runtime of this.runtimes.values()) {
      if (runtime.pollTimer) clearTimeout(runtime.pollTimer);
      if (runtime.quickPollTimer) clearTimeout(runtime.quickPollTimer);
      runtime.pollTimer = null;
      runtime.quickPollTimer = null;
      try {
        runtime.unsubscribeEvents?.();
      } catch {
        // ignore
      }
      runtime.unsubscribeEvents = null;
      try {
        runtime.adapter.dispose?.();
      } catch {
        // ignore
      }
    }
    this.listeners.clear();
  }

  async onOpen(): Promise<ActionResult> {
    const runtime = this.getActiveRuntime();
    if (!runtime) return { ok: true, message: 'Agentes IA' };
    const res = await this.focusRuntime(runtime);
    void this.pollHarness(runtime.adapter.id).catch(() => {});
    return res;
  }

  // ---------------------------------------------------------------------------
  // Polling y publicación de estado
  // ---------------------------------------------------------------------------

  private getActiveRuntime(): HarnessRuntime | undefined {
    return this.runtimes.get(this.activeHarnessId) || this.runtimes.values().next().value;
  }

  private findRuntime(harnessIdRaw: unknown): HarnessRuntime | undefined {
    if (typeof harnessIdRaw === 'string' && harnessIdRaw.trim()) {
      return this.runtimes.get(harnessIdRaw.trim());
    }
    return this.getActiveRuntime();
  }

  private resolveRuntime(payload: Record<string, unknown>): HarnessRuntime | undefined {
    if (typeof payload.harnessId === 'string' && payload.harnessId.trim()) {
      return this.runtimes.get(payload.harnessId.trim());
    }
    return this.getActiveRuntime();
  }

  private safeSnapshot(harnessId: string): HarnessConfigSnapshot {
    try {
      const snap = this.config.get(harnessId);
      return {
        harnessId,
        values: { ...(snap.values || {}) },
        secretsSet: { ...(snap.secretsSet || {}) },
      };
    } catch {
      return { harnessId, values: {}, secretsSet: {} };
    }
  }

  private buildFields(
    adapter: AgentHarnessPort,
    runtime: HarnessRuntime,
    snapshot: HarnessConfigSnapshot
  ): AgentHarnessConfigField[] {
    let base: AgentHarnessConfigField[] = [];
    try {
      base = this.config.getFields(adapter.id) || [];
    } catch {
      base = [];
    }
    return base.map((field) => {
      const next: AgentHarnessConfigField = { ...field };
      if (field.options) next.options = field.options.map((o) => ({ ...o }));
      if (field.type === 'password') {
        next.hasValue = Boolean(snapshot.secretsSet[field.key]);
      }
      if (field.type === 'select') {
        if (field.key === 'model' && runtime.models.length > 0) {
          next.options = runtime.models.map((m) => ({ value: m.id, label: m.label }));
        } else if (field.key === 'agent' && runtime.agents.length > 0) {
          next.options = runtime.agents.map((a) => ({ value: a, label: a }));
        }
        const options = next.options ? [...next.options] : [];
        const current = snapshot.values[field.key];
        if (typeof current === 'string' && current && !options.some((o) => o.value === current)) {
          options.unshift({ value: current, label: `${current} (actual)` });
        }
        next.options = options;
      }
      return next;
    });
  }

  private buildStatus(runtime: HarnessRuntime): AgentHarnessStatus {
    const adapter = runtime.adapter;
    const snapshot = this.safeSnapshot(adapter.id);
    const enabled = snapshot.values.enabled !== false;
    const available = enabled && runtime.available;
    const name = adapter.name || AGENT_HARNESS_LABELS[adapter.id] || adapter.id;

    let capabilities: string[] = [];
    try {
      capabilities = adapter.getCapabilities() || [];
    } catch {
      capabilities = [];
    }

    const runningCount = runtime.conversations.filter((c) => c.runState === 'running').length;
    const selectedModel =
      typeof snapshot.values.model === 'string' ? snapshot.values.model : '';
    const selectedAgent =
      typeof snapshot.values.agent === 'string' ? snapshot.values.agent : '';

    return {
      id: adapter.id,
      name,
      subtitle: adapter.subtitle || '',
      icon: adapter.icon || adapter.id,
      enabled,
      available,
      connected: available,
      mode: !enabled ? 'disabled' : runtime.mode || (available ? 'ready' : 'offline'),
      detail: !enabled
        ? 'Desactivado en configuración'
        : runtime.detail || (available ? `${name} conectado` : `${name} no detectado en este PC`),
      runningCount,
      conversationCount: runtime.conversations.length,
      capabilities: [...capabilities],
      config: { ...snapshot.values },
      secretsSet: { ...snapshot.secretsSet },
      fields: this.buildFields(adapter, runtime, snapshot),
      models: runtime.models.map((m) => ({ ...m })),
      agents: [...runtime.agents],
      selectedModel,
      selectedAgent,
      updatedAt: runtime.updatedAt,
    };
  }

  private buildState(): AgentsState {
    if (!this.runtimes.has(this.activeHarnessId)) {
      const first = this.runtimes.keys().next().value;
      if (typeof first === 'string') this.activeHarnessId = first;
    }
    const active = this.runtimes.get(this.activeHarnessId);
    const harnesses = Array.from(this.runtimes.values()).map((r) => this.buildStatus(r));
    const pendingRequests: AgentPendingRequest[] = [];
    for (const runtime of this.runtimes.values()) {
      for (const req of runtime.pendingRequests) {
        pendingRequests.push({ ...req, options: req.options.map((o) => ({ ...o })) });
      }
    }
    return {
      activeHarnessId: active?.adapter.id || INITIAL_AGENTS_STATE.activeHarnessId,
      harnesses,
      conversations: (active?.conversations || []).map((c) => ({ ...c, tags: [...c.tags] })),
      selectedConversationId: active?.selectedConversationId ?? null,
      selectedMessages: (active?.selectedMessages || []).map((m) => ({ ...m })),
      notifications: this.notifications.map((n) => ({ ...n })),
      pendingRequests,
      updatedAt: Date.now(),
    };
  }

  private signatureOf(state: AgentsState): string {
    const normalized = {
      activeHarnessId: state.activeHarnessId,
      harnesses: state.harnesses.map((h) => {
        const { updatedAt: _ignored, ...rest } = h;
        return rest;
      }),
      conversations: state.conversations,
      selectedConversationId: state.selectedConversationId,
      selectedMessages: state.selectedMessages,
      notifications: state.notifications,
      pendingRequests: state.pendingRequests,
    };
    try {
      return JSON.stringify(normalized);
    } catch {
      return `${Date.now()}_${Math.random()}`;
    }
  }

  private publish(force = false): void {
    if (this.disposed) return;
    const next = this.buildState();
    const sig = this.signatureOf(next);
    if (!force && sig === this.lastPublishedSig) return;
    this.lastPublishedSig = sig;
    this.state = next;
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(this.state);
      } catch {
        // ignorar errores de listeners
      }
    }
  }

  private pollIntervalMs(runtime: HarnessRuntime): number {
    const snap = this.safeSnapshot(runtime.adapter.id);
    const raw = snap.values.pollIntervalMs;
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n)) return 2000;
    return Math.max(500, Math.min(60000, Math.round(n)));
  }

  private schedulePoll(runtime: HarnessRuntime, delayMs?: number): void {
    if (this.disposed || !this.options.enableAutoPoll) return;
    if (runtime.pollTimer) return;
    const delay = delayMs ?? this.pollIntervalMs(runtime);
    const timer = setTimeout(() => {
      runtime.pollTimer = null;
      void this.pollHarness(runtime.adapter.id)
        .catch(() => {})
        .finally(() => {
          if (!this.disposed) this.schedulePoll(runtime);
        });
    }, Math.max(0, delay));
    (timer as { unref?: () => void }).unref?.();
    runtime.pollTimer = timer;
  }

  private quickPoll(runtime: HarnessRuntime, delayMs: number): void {
    if (this.disposed) return;
    if (runtime.quickPollTimer) clearTimeout(runtime.quickPollTimer);
    const timer = setTimeout(() => {
      runtime.quickPollTimer = null;
      void this.pollHarness(runtime.adapter.id).catch(() => {});
    }, Math.max(0, delayMs));
    (timer as { unref?: () => void }).unref?.();
    runtime.quickPollTimer = timer;
  }

  private onHarnessEvent(harnessId: string, ev: AgentHarnessEvent): void {
    const runtime = this.runtimes.get(harnessId);
    if (!runtime || this.disposed) return;
    if (ev.outcome && ev.sessionId) {
      runtime.pendingOutcome.set(ev.sessionId, ev.outcome);
    }
    if (ev.type.startsWith('session.execution.')) {
      // El evento ya trae el desenlace; reconciliar de inmediato con el estado real.
      this.quickPoll(runtime, 120);
      return;
    }
    this.quickPoll(runtime, 350);
  }

  async pollAll(): Promise<void> {
    await Promise.allSettled(
      Array.from(this.runtimes.keys()).map((id) => this.pollHarness(id))
    );
  }

  async pollHarness(harnessId: string): Promise<void> {
    const runtime = this.runtimes.get(harnessId);
    if (!runtime || this.disposed) return;
    if (runtime.polling) return runtime.polling;
    const job = this.doPollHarness(runtime).finally(() => {
      if (runtime.polling === job) runtime.polling = null;
    });
    runtime.polling = job;
    return job;
  }

  private async doPollHarness(runtime: HarnessRuntime): Promise<void> {
    const adapter = runtime.adapter;
    const snapshot = this.safeSnapshot(adapter.id);

    if (snapshot.values.enabled === false) {
      runtime.checked = true;
      runtime.available = false;
      runtime.mode = 'disabled';
      runtime.detail = 'Desactivado en configuración';
      runtime.updatedAt = Date.now();
      runtime.conversations = [];
      runtime.selectedConversationId = null;
      runtime.selectedMessages = [];
      runtime.selectedMessagesFor = null;
      runtime.pendingRequests = [];
      runtime.previousRunStates.clear();
      runtime.pendingOutcome.clear();
      runtime.optimisticRunningAt.clear();
      this.publish();
      return;
    }

    let runtimeStatus: { available: boolean; mode: string; detail: string };
    try {
      runtimeStatus = await adapter.getRuntimeStatus();
    } catch (err) {
      runtimeStatus = {
        available: false,
        mode: 'offline',
        detail: errorMessage(err, `${adapter.name} no disponible`),
      };
    }

    runtime.checked = true;
    runtime.available = Boolean(runtimeStatus.available);
    runtime.mode = runtimeStatus.mode || (runtime.available ? 'ready' : 'offline');
    runtime.detail =
      runtimeStatus.detail ||
      (runtime.available
        ? `${adapter.name} conectado`
        : `${adapter.name} no detectado en este PC`);
    runtime.updatedAt = Date.now();

    if (!runtime.available) {
      runtime.pendingRequests = [];
      this.publish();
      return;
    }

    let rawConversations: AgentConversation[];
    try {
      rawConversations = await adapter.listConversations(30);
    } catch (err) {
      runtime.available = false;
      runtime.mode = 'offline';
      runtime.detail = errorMessage(err, `${adapter.name} sin respuesta`);
      runtime.updatedAt = Date.now();
      runtime.pendingRequests = [];
      this.publish();
      return;
    }

    const rawList = Array.isArray(rawConversations) ? rawConversations : [];
    const conversations: AgentConversation[] = rawList
      .filter((c) => c && c.id)
      .map((c) => this.mergeAnnotations(adapter.id, { ...c, harnessId: adapter.id }));

    if (typeof adapter.listModels === 'function') {
      try {
        const models = await adapter.listModels();
        if (Array.isArray(models)) runtime.models = models.slice(0, 400).map((m) => ({ ...m }));
      } catch {
        // conservar catálogo anterior
      }
    }
    if (typeof adapter.listAgents === 'function') {
      try {
        const agents = await adapter.listAgents();
        if (Array.isArray(agents)) {
          runtime.agents = Array.from(
            new Set(agents.filter((a): a is string => typeof a === 'string' && Boolean(a.trim())))
          );
        }
      } catch {
        // conservar catálogo anterior
      }
    }

    const now = Date.now();
    const seenIds = new Set<string>();
    const newNotifications: AgentCompletionNotification[] = [];

    for (const conv of conversations) {
      seenIds.add(conv.id);
      const current = conv.runState;
      const prev = runtime.previousRunStates.get(conv.id);
      if (prev !== undefined) {
        const wasActive = prev === 'running' || prev === 'cancelling';
        if (wasActive && current === 'idle') {
          const optimisticAt = runtime.optimisticRunningAt.get(conv.id);
          runtime.optimisticRunningAt.delete(conv.id);
          // Evitar falsos positivos si el backend aún no refleja el inicio del prompt.
          if (optimisticAt === undefined || now - optimisticAt >= OPTIMISTIC_RUNNING_WINDOW_MS) {
            const outcome = runtime.pendingOutcome.get(conv.id) || conv.outcome;
            const conversationTitle =
              conv.title?.trim() || conv.summary?.trim() || 'Tarea sin título';
            const harnessName =
              adapter.name || AGENT_HARNESS_LABELS[adapter.id] || adapter.id;
            newNotifications.push({
              id: `ag_${adapter.id}_${conv.id.slice(0, 10)}_${now}_${++this.notifSeq}`,
              harnessId: adapter.id,
              harnessName,
              conversationId: conv.id,
              conversationTitle,
              title: `${harnessName} terminó la tarea`,
              detail: `Conversación: ${conversationTitle}`,
              ...(outcome ? { outcome } : {}),
              finishedAt: now,
            });
            runtime.pendingOutcome.delete(conv.id);
          }
        }
        if (current === 'running') runtime.optimisticRunningAt.delete(conv.id);
      }
      runtime.previousRunStates.set(conv.id, current);
    }

    // Evitar crecimiento ilimitado de estados de conversaciones que ya no aparecen.
    if (runtime.previousRunStates.size > 300) {
      for (const key of Array.from(runtime.previousRunStates.keys())) {
        if (!seenIds.has(key)) {
          runtime.previousRunStates.delete(key);
          runtime.pendingOutcome.delete(key);
          runtime.optimisticRunningAt.delete(key);
          if (runtime.previousRunStates.size <= 200) break;
        }
      }
    }

    let pending: AgentPendingRequest[] = [];
    if (typeof adapter.listPendingRequests === 'function') {
      try {
        const found = await adapter.listPendingRequests(conversations);
        const existingById = new Map(runtime.pendingRequests.map((r) => [r.id, r]));
        const seenRequestIds = new Set<string>();
        const accumulated: AgentPendingRequest[] = [];
        for (const req of Array.isArray(found) ? found : []) {
          if (!req || !req.id || seenRequestIds.has(req.id)) continue;
          seenRequestIds.add(req.id);
          if (runtime.dismissedRequestIds.has(req.id)) continue;
          const existing = existingById.get(req.id);
          accumulated.push({
            ...req,
            harnessId: adapter.id,
            harnessName: req.harnessName || adapter.name,
            options: (req.options || []).map((o) => ({ ...o })),
            createdAt: existing?.createdAt ?? req.createdAt ?? now,
          });
        }
        pending = accumulated.slice(0, MAX_PENDING_REQUESTS_PER_HARNESS);
      } catch {
        pending = runtime.pendingRequests;
      }
    }

    let selectedId = runtime.selectedConversationId;
    if (!selectedId || !conversations.some((c) => c.id === selectedId)) {
      const preferred = conversations.find((c) => !c.archived) || conversations[0];
      selectedId = preferred?.id ?? null;
    }

    let selectedMessages = runtime.selectedMessages;
    if (selectedId) {
      if (runtime.selectedMessagesFor !== selectedId) {
        selectedMessages = [];
        runtime.selectedMessagesFor = selectedId;
      }
      try {
        selectedMessages = await adapter.getMessages(selectedId, 25);
      } catch {
        // conservar los mensajes previos si la lectura falla momentáneamente
      }
    } else {
      selectedMessages = [];
      runtime.selectedMessagesFor = null;
    }

    runtime.conversations = conversations;
    runtime.selectedConversationId = selectedId;
    runtime.selectedMessages = selectedMessages;
    runtime.pendingRequests = pending;
    runtime.updatedAt = now;

    if (newNotifications.length > 0) {
      this.notifications.push(...newNotifications);
      if (this.notifications.length > MAX_NOTIFICATIONS) {
        this.notifications.splice(0, this.notifications.length - MAX_NOTIFICATIONS);
      }
    }

    this.publish();
  }

  private mergeAnnotations(harnessId: string, conv: AgentConversation): AgentConversation {
    let local: { pinned?: boolean; starred?: boolean; archived?: boolean } | undefined;
    try {
      local = this.annotations.get(harnessId, conv.id);
    } catch {
      local = undefined;
    }
    if (!local) return conv;
    return {
      ...conv,
      pinned: local.pinned ?? conv.pinned,
      starred: local.starred ?? conv.starred,
      archived: local.archived ?? conv.archived,
    };
  }

  // ---------------------------------------------------------------------------
  // Acciones
  // ---------------------------------------------------------------------------

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    switch (action) {
      case 'focus': {
        const runtime = this.resolveRuntime(payload);
        if (!runtime) return { ok: false, error: 'Harness no encontrado' };
        return this.focusRuntime(runtime);
      }

      case 'refresh': {
        const runtime = this.resolveRuntime(payload);
        if (!runtime) return { ok: false, error: 'Harness no encontrado' };
        await this.pollHarness(runtime.adapter.id);
        const status = this.buildStatus(runtime);
        return {
          ok: true,
          message: status.available
            ? `${status.name}: ${status.conversationCount} conversaciones (${status.runningCount} activas)`
            : `${status.name}: ${status.detail}`,
        };
      }

      case 'reload_harness':
      case 'reconnect': {
        const runtime = this.resolveRuntime(payload);
        if (!runtime) return { ok: false, error: 'Harness no encontrado' };
        try {
          await runtime.adapter.reloadConfig?.();
        } catch {
          // el siguiente poll reportará el estado real
        }
        runtime.models = [];
        runtime.agents = [];
        runtime.selectedMessagesFor = null;
        await this.pollHarness(runtime.adapter.id);
        const status = this.buildStatus(runtime);
        return {
          ok: true,
          message: status.available
            ? `${status.name} reconectado`
            : `${status.name}: ${status.detail}`,
        };
      }

      case 'select_harness': {
        const runtime = this.findRuntime(payload.harnessId ?? payload.id);
        if (!runtime) return { ok: false, error: 'Harness no encontrado' };
        this.activeHarnessId = runtime.adapter.id;
        if (typeof payload.conversationId === 'string' && payload.conversationId.trim()) {
          return this.selectConversation(runtime, payload.conversationId.trim());
        }
        this.publish(true);
        if (!runtime.checked) {
          void this.pollHarness(runtime.adapter.id).catch(() => {});
        }
        return { ok: true, message: `Vista: ${runtime.adapter.name}` };
      }

      case 'select_conversation': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) return { ok: false, error: 'Falta ID de conversación' };
        let runtime = this.resolveRuntime(payload);
        const has = (r: HarnessRuntime | undefined): boolean =>
          Boolean(r && r.conversations.some((c) => c.id === id));
        if (!has(runtime)) {
          const other = Array.from(this.runtimes.values()).find((r) => has(r));
          if (other) runtime = other;
        }
        if (!runtime) return { ok: false, error: 'Harness no encontrado' };
        if (!has(runtime)) return { ok: false, error: 'Conversación no encontrada' };
        return this.selectConversation(runtime, id);
      }

      case 'send_to_active_window': {
        return this.actionSendPrompt(payload);
      }

      case 'create_prompt': {
        return this.actionCreatePrompt(payload);
      }

      case 'toggle_pin':
      case 'toggle_star':
      case 'archive': {
        return this.actionUpdateAnnotation(action, payload);
      }

      case 'set_model': {
        return this.actionSetModel(payload);
      }

      case 'set_agent': {
        return this.actionSetAgent(payload);
      }

      case 'interrupt': {
        return this.actionInterrupt(payload);
      }

      case 'force_send': {
        const runtime = this.resolveRuntime(payload);
        if (!runtime) return { ok: false, error: 'Harness no encontrado' };
        const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
        if (!prompt) return { ok: false, error: 'El prompt está vacío' };
        const conversationId =
          typeof payload.conversationId === 'string' && payload.conversationId.trim()
            ? payload.conversationId.trim()
            : runtime.selectedConversationId || undefined;
        // Best-effort interrupt first to unstick any hung task
        if (conversationId && typeof runtime.adapter.interrupt === 'function') {
          try {
            await runtime.adapter.interrupt(conversationId);
          } catch {
            // proceed with sending even if interrupt wasn't needed
          }
          await sleep(250);
        }
        return this.executeAction('send_to_active_window', {
          harnessId: runtime.adapter.id,
          conversationId,
          prompt,
          ...(typeof payload.clientMsgId === 'string' ? { clientMsgId: payload.clientMsgId } : {}),
        });
      }

      case 'get_harness_config': {
        const runtime = this.resolveRuntime(payload);
        if (!runtime) return { ok: false, error: 'Harness no encontrado' };
        const harness = this.buildStatus(runtime);
        return { ok: true, data: { harness } };
      }

      case 'update_harness_config': {
        return this.actionUpdateConfig(payload);
      }

      case 'dismiss_notification': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (id) {
          const idx = this.notifications.findIndex((n) => n.id === id);
          if (idx >= 0) this.notifications.splice(idx, 1);
        } else {
          this.notifications.shift();
        }
        this.publish(true);
        return { ok: true, message: 'Alerta cerrada' };
      }

      case 'respond_pending_request':
      case 'respond_pending_prompt': {
        return this.actionRespondRequest(payload);
      }

      case 'dismiss_pending_request':
      case 'dismiss_pending_prompt': {
        return this.actionDismissRequest(payload);
      }

      default:
        return { ok: false, error: `Acción no soportada en Agentes IA: ${action}` };
    }
  }

  private async focusRuntime(runtime: HarnessRuntime): Promise<ActionResult> {
    const adapter = runtime.adapter;
    let hints: { processes: string[]; titles: string[] } = {
      processes: [adapter.name],
      titles: [adapter.name],
    };
    try {
      const provided = adapter.getFocusHints?.();
      if (provided) hints = provided;
    } catch {
      // usar hints por nombre
    }

    let focused = false;
    try {
      const procHints = (hints.processes || []).filter((p) => Boolean(p));
      if (procHints.length > 0) {
        focused = await this.windowControl.focusWindowByProcess(procHints);
      }
    } catch {
      focused = false;
    }
    if (!focused) {
      try {
        const titleHints = (hints.titles || []).filter((t) => Boolean(t));
        if (titleHints.length > 0) {
          focused = await this.windowControl.focusWindowByTitle(titleHints);
        }
      } catch {
        focused = false;
      }
    }
    return {
      ok: true,
      message: focused ? `${adapter.name} al frente` : `${adapter.name} enfocado`,
    };
  }

  private async selectConversation(
    runtime: HarnessRuntime,
    conversationId: string
  ): Promise<ActionResult> {
    const adapter = runtime.adapter;
    let messages: AgentMessage[] = [];
    try {
      messages = await adapter.getMessages(conversationId, 25);
    } catch (err) {
      return {
        ok: false,
        error: errorMessage(err, `No se pudieron leer los mensajes de ${adapter.name}`),
      };
    }
    runtime.selectedConversationId = conversationId;
    runtime.selectedMessages = Array.isArray(messages) ? messages : [];
    runtime.selectedMessagesFor = conversationId;
    runtime.updatedAt = Date.now();
    this.activeHarnessId = adapter.id;
    this.publish(true);
    return { ok: true };
  }

  private async actionSendPrompt(payload: Record<string, unknown>): Promise<ActionResult> {
    const runtime = this.resolveRuntime(payload);
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const adapter = runtime.adapter;
    const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
    const clientMsgId = typeof payload.clientMsgId === 'string' ? payload.clientMsgId.trim() : '';
    const conversationId =
      typeof payload.conversationId === 'string' && payload.conversationId.trim()
        ? payload.conversationId.trim()
        : typeof payload.id === 'string' && payload.id.trim()
          ? payload.id.trim()
          : undefined;

    if (!prompt) return { ok: false, error: 'Escribe un mensaje para enviar' };

    const snap = this.safeSnapshot(adapter.id);
    if (snap.values.enabled === false) {
      return { ok: false, error: `${adapter.name} está desactivado en configuración` };
    }

    const dedupeKey = clientMsgId
      ? messageDedupeKey(adapter.id, conversationId, clientMsgId)
      : '';
    if (dedupeKey && runtime.processedClientMsgIds.has(dedupeKey)) {
      return { ok: true, message: 'Prompt ya entregado (deduplicado)' };
    }

    let deliveryError: Error | null = null;
    let deduped = false;

    const job = runtime.sendChain.then(async () => {
      try {
        if (dedupeKey && runtime.processedClientMsgIds.has(dedupeKey)) {
          deduped = true;
          return;
        }
        await adapter.sendPrompt({
          prompt,
          conversationId,
          clientMsgId: clientMsgId || undefined,
        });
        if (dedupeKey) {
          runtime.processedClientMsgIds.add(dedupeKey);
          if (runtime.processedClientMsgIds.size > MAX_PROCESSED_MSG_IDS) {
            const first = runtime.processedClientMsgIds.values().next().value;
            if (first) runtime.processedClientMsgIds.delete(first);
          }
        }
        if (conversationId) {
          runtime.previousRunStates.set(conversationId, 'running');
          runtime.optimisticRunningAt.set(conversationId, Date.now());
          runtime.conversations = runtime.conversations.map((c) =>
            c.id === conversationId ? { ...c, runState: 'running' } : c
          );
          runtime.updatedAt = Date.now();
          this.publish();
        }
        if (this.options.sendThrottleMs > 0) {
          await sleep(this.options.sendThrottleMs);
        }
      } catch (err) {
        deliveryError = err instanceof Error ? err : new Error(String(err));
      }
    });
    runtime.sendChain = job.catch(() => {});
    await job;

    if (deliveryError) {
      return { ok: false, error: (deliveryError as Error).message };
    }
    if (deduped) {
      return { ok: true, message: 'Prompt ya entregado (deduplicado)' };
    }

    this.quickPoll(runtime, 800);
    return { ok: true, message: `✓ Prompt entregado a ${adapter.name}` };
  }

  private async actionCreatePrompt(payload: Record<string, unknown>): Promise<ActionResult> {
    const runtime = this.resolveRuntime(payload);
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const adapter = runtime.adapter;
    const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
    if (!prompt) {
      return { ok: false, error: `Escribe un prompt para enviar a ${adapter.name}` };
    }
    const snap = this.safeSnapshot(adapter.id);
    if (snap.values.enabled === false) {
      return { ok: false, error: `${adapter.name} está desactivado en configuración` };
    }

    const title =
      typeof payload.title === 'string' && payload.title.trim()
        ? payload.title.trim()
        : undefined;
    const model =
      typeof payload.model === 'string' && payload.model.trim()
        ? payload.model.trim()
        : undefined;
    const agent =
      typeof payload.agent === 'string' && payload.agent.trim()
        ? payload.agent.trim()
        : undefined;

    try {
      const created = await adapter.createConversation({ prompt, title, model, agent });
      if (!created || !created.id) {
        return { ok: false, error: `${adapter.name} no devolvió la conversación creada` };
      }
      const conversation = this.mergeAnnotations(adapter.id, {
        ...created,
        harnessId: adapter.id,
        title:
          created.title?.trim() ||
          title ||
          prompt.replace(/\s+/g, ' ').trim().slice(0, 60),
        tags: Array.isArray(created.tags) ? [...created.tags] : [],
      });

      runtime.previousRunStates.set(conversation.id, 'running');
      runtime.optimisticRunningAt.set(conversation.id, Date.now());
      runtime.conversations = [
        conversation,
        ...runtime.conversations.filter((c) => c.id !== conversation.id),
      ];
      runtime.selectedConversationId = conversation.id;
      runtime.selectedMessages = [];
      runtime.selectedMessagesFor = null;
      runtime.updatedAt = Date.now();
      this.activeHarnessId = adapter.id;
      this.publish(true);
      this.quickPoll(runtime, 900);

      return {
        ok: true,
        message: `Nueva conversación creada en ${adapter.name}`,
        data: { conversation },
      };
    } catch (err) {
      return {
        ok: false,
        error: errorMessage(err, `No se pudo crear la conversación en ${adapter.name}`),
      };
    }
  }

  private async actionUpdateAnnotation(
    action: 'toggle_pin' | 'toggle_star' | 'archive',
    payload: Record<string, unknown>
  ): Promise<ActionResult> {
    const id = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!id) return { ok: false, error: 'Falta ID de conversación' };

    let runtime = this.resolveRuntime(payload);
    if (runtime && !runtime.conversations.some((c) => c.id === id)) {
      const other = Array.from(this.runtimes.values()).find((r) =>
        r.conversations.some((c) => c.id === id)
      );
      if (other) runtime = other;
    }
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const target = runtime.conversations.find((c) => c.id === id);
    if (!target) return { ok: false, error: 'Conversación no encontrada' };

    const adapter = runtime.adapter;
    let key: AnnotationKey;
    let value: boolean;
    if (action === 'toggle_pin') {
      key = 'pinned';
      value = !target.pinned;
    } else if (action === 'toggle_star') {
      key = 'starred';
      value = !target.starred;
    } else {
      key = 'archived';
      value = typeof payload.archived === 'boolean' ? payload.archived : true;
    }

    let nativeSupported = true;
    let nativeSucceeded = false;
    if (typeof adapter.updateConversation === 'function') {
      try {
        await adapter.updateConversation(id, { [key]: value });
        nativeSucceeded = true;
      } catch {
        nativeSucceeded = false;
      }
    } else {
      nativeSupported = false;
    }

    try {
      const existing = this.annotations.get(adapter.id, id);
      if (nativeSupported && nativeSucceeded) {
        // Solo mantenemos espejo local si ya existía una anotación local.
        if (existing) this.annotations.set(adapter.id, id, { [key]: value });
      } else {
        this.annotations.set(adapter.id, id, { [key]: value });
      }
    } catch {
      // si falla la persistencia local, al menos reflejamos el cambio en memoria
    }

    runtime.conversations = runtime.conversations.map((c) =>
      c.id === id ? { ...c, [key]: value } : c
    );
    runtime.updatedAt = Date.now();
    this.publish();
    this.quickPoll(runtime, 300);

    const message =
      action === 'toggle_pin'
        ? value
          ? 'Conversación fijada'
          : 'Desfijada'
        : action === 'toggle_star'
          ? value
            ? 'Marcada con estrella'
            : 'Sin estrella'
          : value
            ? 'Conversación archivada'
            : 'Conversación restaurada';
    return { ok: true, message };
  }

  private async actionSetModel(payload: Record<string, unknown>): Promise<ActionResult> {
    const runtime = this.resolveRuntime(payload);
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const adapter = runtime.adapter;
    const model = typeof payload.model === 'string' ? payload.model.trim() : '';
    if (!model) return { ok: false, error: 'Modelo inválido' };

    let hasField = false;
    try {
      hasField = (this.config.getFields(adapter.id) || []).some((f) => f.key === 'model');
    } catch {
      hasField = false;
    }
    if (!hasField) return { ok: false, error: `${adapter.name} no permite cambiar modelo` };

    const conversationId =
      typeof payload.conversationId === 'string' && payload.conversationId.trim()
        ? payload.conversationId.trim()
        : runtime.selectedConversationId || undefined;

    try {
      if (conversationId && typeof adapter.setModel === 'function') {
        await adapter.setModel(model, conversationId);
      }
      const res = this.config.update(adapter.id, { model });
      if (res.error) return { ok: false, error: res.error };
    } catch (err) {
      return { ok: false, error: errorMessage(err, 'No se pudo cambiar el modelo') };
    }

    runtime.updatedAt = Date.now();
    this.publish(true);
    this.quickPoll(runtime, 500);
    return {
      ok: true,
      message:
        conversationId && typeof adapter.setModel === 'function'
          ? `Modelo aplicado en ${adapter.name}`
          : `Modelo predeterminado actualizado en ${adapter.name}`,
    };
  }

  private async actionSetAgent(payload: Record<string, unknown>): Promise<ActionResult> {
    const runtime = this.resolveRuntime(payload);
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const adapter = runtime.adapter;
    const agent = typeof payload.agent === 'string' ? payload.agent.trim() : '';

    let hasField = false;
    try {
      hasField = (this.config.getFields(adapter.id) || []).some((f) => f.key === 'agent');
    } catch {
      hasField = false;
    }
    if (!hasField) return { ok: false, error: `${adapter.name} no permite cambiar agente` };
    if (!agent) return { ok: false, error: 'Agente inválido' };

    const conversationId =
      typeof payload.conversationId === 'string' && payload.conversationId.trim()
        ? payload.conversationId.trim()
        : runtime.selectedConversationId || undefined;

    try {
      if (conversationId && typeof adapter.setAgent === 'function') {
        await adapter.setAgent(agent, conversationId);
      }
      const res = this.config.update(adapter.id, { agent });
      if (res.error) return { ok: false, error: res.error };
    } catch (err) {
      return { ok: false, error: errorMessage(err, 'No se pudo cambiar el agente') };
    }

    runtime.updatedAt = Date.now();
    this.publish(true);
    this.quickPoll(runtime, 500);
    return {
      ok: true,
      message:
        conversationId && typeof adapter.setAgent === 'function'
          ? `Agente aplicado en ${adapter.name}`
          : `Agente predeterminado actualizado en ${adapter.name}`,
    };
  }

  private async actionInterrupt(payload: Record<string, unknown>): Promise<ActionResult> {
    const runtime = this.resolveRuntime(payload);
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const adapter = runtime.adapter;
    const id =
      typeof payload.id === 'string' && payload.id.trim()
        ? payload.id.trim()
        : typeof payload.conversationId === 'string' && payload.conversationId.trim()
          ? payload.conversationId.trim()
          : runtime.selectedConversationId || '';
    if (!id) return { ok: false, error: 'Falta ID de conversación' };
    if (typeof adapter.interrupt !== 'function') {
      return { ok: false, error: `${adapter.name} no permite interrumpir tareas` };
    }
    try {
      await adapter.interrupt(id);
    } catch (err) {
      return { ok: false, error: errorMessage(err, 'No se pudo interrumpir la tarea') };
    }
    runtime.conversations = runtime.conversations.map((c) =>
      c.id === id ? { ...c, runState: 'cancelling' } : c
    );
    runtime.updatedAt = Date.now();
    this.publish();
    this.quickPoll(runtime, 700);
    return { ok: true, message: `Interrumpiendo tarea en ${adapter.name}` };
  }

  private async actionUpdateConfig(payload: Record<string, unknown>): Promise<ActionResult> {
    const runtime = this.resolveRuntime(payload);
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const adapter = runtime.adapter;
    const rawPatch = payload.patch ?? payload.values ?? payload.config;
    if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
      return { ok: false, error: 'Configuración inválida' };
    }
    const patch = rawPatch as Record<string, unknown>;

    let result;
    try {
      result = this.config.update(adapter.id, patch);
    } catch (err) {
      return { ok: false, error: errorMessage(err, 'No se pudo guardar la configuración') };
    }
    if (result.error) return { ok: false, error: result.error };

    const keys = Object.keys(patch);
    const needsReconnect = keys.some((k) => !RECONNECT_EXEMPT_KEYS.has(k));

    if (result.changed) {
      if (needsReconnect) {
        try {
          await adapter.reloadConfig?.();
        } catch {
          // el siguiente poll reportará el estado real
        }
        runtime.models = [];
        runtime.agents = [];
        runtime.selectedMessagesFor = null;
      }
      runtime.updatedAt = Date.now();

      const snap = this.safeSnapshot(adapter.id);
      if (snap.values.enabled === false) {
        runtime.available = false;
        runtime.mode = 'disabled';
        runtime.detail = 'Desactivado en configuración';
        runtime.conversations = [];
        runtime.selectedConversationId = null;
        runtime.selectedMessages = [];
        runtime.selectedMessagesFor = null;
        runtime.pendingRequests = [];
        runtime.previousRunStates.clear();
        runtime.pendingOutcome.clear();
        runtime.optimisticRunningAt.clear();
        this.publish(true);
      } else {
        await this.pollHarness(adapter.id);
      }

      if (runtime.pollTimer) {
        clearTimeout(runtime.pollTimer);
        runtime.pollTimer = null;
      }
      this.schedulePoll(runtime);
    } else {
      this.publish();
    }

    const harness = this.buildStatus(runtime);
    return {
      ok: true,
      message: result.changed
        ? `Configuración de ${harness.name} guardada`
        : `Sin cambios en ${harness.name}`,
      data: { harness, changed: result.changed },
    };
  }

  private findRequest(requestId: string, harnessIdRaw: unknown): {
    runtime: HarnessRuntime;
    request: AgentPendingRequest;
  } | null {
    if (typeof harnessIdRaw === 'string' && harnessIdRaw.trim()) {
      const runtime = this.runtimes.get(harnessIdRaw.trim());
      const request = runtime?.pendingRequests.find((r) => r.id === requestId);
      if (runtime && request) return { runtime, request };
      return null;
    }
    for (const runtime of this.runtimes.values()) {
      const request = runtime.pendingRequests.find((r) => r.id === requestId);
      if (request) return { runtime, request };
    }
    return null;
  }

  private isRequestDismissed(requestId: string): boolean {
    for (const runtime of this.runtimes.values()) {
      if (runtime.dismissedRequestIds.has(requestId)) return true;
    }
    return false;
  }

  private async actionRespondRequest(payload: Record<string, unknown>): Promise<ActionResult> {
    const requestId =
      typeof payload.requestId === 'string' && payload.requestId.trim()
        ? payload.requestId.trim()
        : typeof payload.promptId === 'string' && payload.promptId.trim()
          ? payload.promptId.trim()
          : typeof payload.id === 'string' && payload.id.trim()
            ? payload.id.trim()
            : '';
    if (!requestId) return { ok: false, error: 'Falta ID de solicitud' };

    const found = this.findRequest(requestId, payload.harnessId);
    if (!found) {
      if (this.isRequestDismissed(requestId)) {
        return { ok: true, message: 'Este comando ya fue respondido anteriormente' };
      }
      return { ok: false, error: 'Solicitud no encontrada o ya resuelta' };
    }
    const { runtime, request } = found;
    const adapter = runtime.adapter;
    if (runtime.dismissedRequestIds.has(requestId)) {
      return { ok: true, message: 'Este comando ya fue respondido anteriormente' };
    }
    if (runtime.handlingRequestIds.has(requestId)) {
      return { ok: false, error: 'La solicitud ya se está enviando' };
    }
    if (typeof adapter.respondRequest !== 'function') {
      return { ok: false, error: `${adapter.name} no permite responder solicitudes` };
    }

    const validKinds = new Set(['approve', 'deny', 'choice', 'focus_pc', 'always', 'reject']);
    const kindRaw = typeof payload.kind === 'string' ? payload.kind : '';
    let kind: AgentRequestOption['kind'] | undefined = validKinds.has(kindRaw)
      ? (kindRaw as AgentRequestOption['kind'])
      : undefined;
    let value = typeof payload.value === 'string' ? payload.value : undefined;
    const optionId = typeof payload.optionId === 'string' ? payload.optionId : undefined;
    let fieldKey = typeof payload.fieldKey === 'string' ? payload.fieldKey : undefined;
    const multi = payload.multi === true;

    if (!kind) {
      const option = request.options?.find(
        (o) =>
          (optionId && o.id === optionId) ||
          (value !== undefined && o.value === value && (!fieldKey || o.fieldKey === fieldKey))
      );
      kind = option?.kind ?? (request.kind === 'question' ? 'choice' : 'approve');
      if (option) {
        if (value === undefined) value = option.value;
        if (!fieldKey) fieldKey = option.fieldKey;
      }
    }

    const answer: AgentRequestAnswer = { kind, value, optionId, fieldKey, multi };
    runtime.handlingRequestIds.add(requestId);
    try {
      await adapter.respondRequest(request, answer);
    } catch (err) {
      runtime.handlingRequestIds.delete(requestId);
      return {
        ok: false,
        error: errorMessage(err, `No se pudo responder la solicitud en ${adapter.name}`),
      };
    }
    runtime.handlingRequestIds.delete(requestId);

    runtime.dismissedRequestIds.add(requestId);
    if (runtime.dismissedRequestIds.size > MAX_DISMISSED_IDS) {
      const first = runtime.dismissedRequestIds.values().next().value;
      if (first) runtime.dismissedRequestIds.delete(first);
    }
    runtime.pendingRequests = runtime.pendingRequests.filter((r) => r.id !== requestId);
    runtime.updatedAt = Date.now();
    this.publish();

    this.quickPoll(runtime, 600);
    const message =
      kind === 'approve'
        ? `Comando aprobado en ${adapter.name}`
        : kind === 'always'
          ? `Permiso concedido siempre en ${adapter.name}`
          : kind === 'deny' || kind === 'reject'
            ? `Comando rechazado en ${adapter.name}`
            : kind === 'choice'
              ? `Opción enviada a ${adapter.name}`
              : `Ventana de ${adapter.name} enfocada`;
    return { ok: true, message };
  }

  private actionDismissRequest(payload: Record<string, unknown>): ActionResult {
    const requestId =
      typeof payload.requestId === 'string' && payload.requestId.trim()
        ? payload.requestId.trim()
        : typeof payload.promptId === 'string' && payload.promptId.trim()
          ? payload.promptId.trim()
          : typeof payload.id === 'string' && payload.id.trim()
            ? payload.id.trim()
            : '';
    if (!requestId) return { ok: false, error: 'Falta ID de solicitud' };
    const found = this.findRequest(requestId, payload.harnessId);
    if (!found) {
      if (this.isRequestDismissed(requestId)) {
        return { ok: true, message: 'Solicitud ya descartada' };
      }
      return { ok: false, error: 'Solicitud no encontrada' };
    }
    const { runtime } = found;
    runtime.dismissedRequestIds.add(requestId);
    if (runtime.dismissedRequestIds.size > MAX_DISMISSED_IDS) {
      const first = runtime.dismissedRequestIds.values().next().value;
      if (first) runtime.dismissedRequestIds.delete(first);
    }
    runtime.pendingRequests = runtime.pendingRequests.filter((r) => r.id !== requestId);
    runtime.updatedAt = Date.now();
    this.publish();
    return { ok: true, message: 'Solicitud descartada' };
  }
}
