import {
  type ActionResult,
  type AgentCompletionNotification,
  type AgentConversation,
  type AgentMessage,
  type AgentPendingRequest,
  type AgentRequestOption,
  type AgentsState,
  type ModuleDescriptor,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';
import type {
  AgentHarnessPort,
  AgentHarnessEvent,
} from '../../../domain/ports/out/AgentHarnessPort.js';
import {
  extractRequestId,
  formatRequestAnswerMessage,
  resolveRequestAnswer,
} from './harnessRequestActions.js';
import type { HarnessConfigPort } from '../../../domain/ports/out/HarnessConfigPort.js';
import type { AgentAnnotationsPort } from '../../../domain/ports/out/AgentAnnotationsPort.js';
import {
  appendNotifications,
  collectCompletionNotifications,
  reconcilePendingRequests,
  recordDismissedRequestId,
} from './harnessAlerts.js';
import {
  buildAgentsState,
  buildHarnessStatus,
  computeStateSignature,
  mergeConversationAnnotations,
  resetRuntimeOnDisable,
  resolvePollIntervalMs,
  safeConfigSnapshot,
} from './harnessState.js';
import {
  RECONNECT_EXEMPT_KEYS,
  createInitialRuntime,
  errorMessage,
  sleep,
  type AnnotationKey,
  type HarnessModuleOptions,
  type HarnessRuntime,
} from './harnessUtils.js';
import {
  isQuotaOrRateLimitError,
  pickNextFallbackHarness,
  pickNextFreeModel,
} from './harnessFallback.js';
import { enqueuePromptDelivery } from './promptQueue.js';

export type { HarnessModuleOptions };

export class HarnessModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'agents',
    name: 'Agentes IA',
    subtitle: 'Antigravity, OpenCode y Gemini CLI: chat, permisos y alertas',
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
      'close_harness',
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
      const runtime = createInitialRuntime(adapter);
      runtime.mode = 'checking';
      runtime.detail = 'Verificando...';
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

  private buildState(): AgentsState {
    const built = buildAgentsState(
      this.runtimes,
      this.activeHarnessId,
      this.config,
      this.notifications
    );
    this.activeHarnessId = built.activeHarnessId;
    return built.state;
  }

  private publish(force = false): void {
    if (this.disposed) return;
    const next = this.buildState();
    const sig = computeStateSignature(next);
    if (!force && sig === this.lastPublishedSig) return;
    this.lastPublishedSig = sig;
    this.state = next;
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(this.state);
      } catch {
        // ignore listener errors
      }
    }
  }

  private schedulePoll(runtime: HarnessRuntime, delayMs?: number): void {
    if (this.disposed || !this.options.enableAutoPoll) return;
    if (runtime.pollTimer) return;
    const delay = delayMs ?? resolvePollIntervalMs(this.config, runtime.adapter.id);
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
    this.quickPoll(runtime, ev.type.startsWith('session.execution.') ? 120 : 350);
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
    const snapshot = safeConfigSnapshot(this.config, adapter.id);

    if (snapshot.values.enabled === false) {
      resetRuntimeOnDisable(runtime);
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

    const conversations: AgentConversation[] = (Array.isArray(rawConversations) ? rawConversations : [])
      .filter((c) => c && c.id)
      .map((c) => mergeConversationAnnotations(this.annotations, adapter.id, { ...c, harnessId: adapter.id }));

    if (typeof adapter.listModels === 'function') {
      try {
        const models = await adapter.listModels();
        if (Array.isArray(models)) runtime.models = models.slice(0, 400).map((m) => ({ ...m }));
      } catch {
        // keep previous model catalog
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
        // keep previous agent catalog
      }
    }

    const now = Date.now();
    const newNotifications = collectCompletionNotifications(
      runtime,
      conversations,
      now,
      () => ++this.notifSeq
    );

    let pending: AgentPendingRequest[] = [];
    if (typeof adapter.listPendingRequests === 'function') {
      try {
        const found = await adapter.listPendingRequests(conversations);
        pending = reconcilePendingRequests(runtime, found, now);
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
        // keep previous messages if read fails temporarily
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

    appendNotifications(this.notifications, newNotifications);
    this.publish();
  }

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
        const status = buildHarnessStatus(this.config, runtime);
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
          // next poll reports real state
        }
        runtime.models = [];
        runtime.agents = [];
        runtime.selectedMessagesFor = null;
        await this.pollHarness(runtime.adapter.id);
        const status = buildHarnessStatus(this.config, runtime);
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
      case 'send_to_active_window':
        return this.actionSendPrompt(payload);
      case 'create_prompt':
        return this.actionCreatePrompt(payload);
      case 'toggle_pin':
      case 'toggle_star':
      case 'archive':
        return this.actionUpdateAnnotation(action, payload);
      case 'set_model':
        return this.actionSetModel(payload);
      case 'set_agent':
        return this.actionSetAgent(payload);
      case 'interrupt':
        return this.actionInterrupt(payload);
      case 'close_harness':
        return this.actionCloseHarness(payload);
      case 'force_send': {
        const runtime = this.resolveRuntime(payload);
        if (!runtime) return { ok: false, error: 'Harness no encontrado' };
        const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
        if (!prompt) return { ok: false, error: 'El prompt está vacío' };
        const conversationId =
          typeof payload.conversationId === 'string' && payload.conversationId.trim()
            ? payload.conversationId.trim()
            : runtime.selectedConversationId || undefined;
        if (conversationId && typeof runtime.adapter.interrupt === 'function') {
          try {
            await runtime.adapter.interrupt(conversationId);
          } catch {
            // proceed even if interrupt wasn't needed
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
        return { ok: true, data: { harness: buildHarnessStatus(this.config, runtime) } };
      }
      case 'update_harness_config':
        return this.actionUpdateConfig(payload);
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
      case 'respond_pending_prompt':
        return this.actionRespondRequest(payload);
      case 'dismiss_pending_request':
      case 'dismiss_pending_prompt':
        return this.actionDismissRequest(payload);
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
      // use default hints
    }

    let focused = false;
    try {
      const procHints = (hints.processes || []).filter(Boolean);
      if (procHints.length > 0) {
        focused = await this.windowControl.focusWindowByProcess(procHints);
      }
    } catch {
      focused = false;
    }
    if (!focused) {
      try {
        const titleHints = (hints.titles || []).filter(Boolean);
        if (titleHints.length > 0) {
          focused = await this.windowControl.focusWindowByTitle(titleHints);
        }
      } catch {
        focused = false;
      }
    }
    if (focused) {
      return {
        ok: true,
        message: `${adapter.name} al frente`,
      };
    }

    if (typeof adapter.launch === 'function') {
      const launched = await adapter.launch();
      if (launched.ok) {
        void this.doPollHarness(runtime);
        return { ok: true, message: launched.message };
      }
      return { ok: false, error: launched.message };
    }

    return {
      ok: false,
      error: `${adapter.name} no está abierto en el PC`,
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
    const snap = safeConfigSnapshot(this.config, adapter.id);
    if (snap.values.enabled === false) {
      return { ok: false, error: `${adapter.name} está desactivado en configuración` };
    }

    const currentSelected = typeof snap.values.model === 'string' ? snap.values.model.trim() : '';
    if (!currentSelected && typeof adapter.setModel === 'function' && runtime.models.length > 0) {
      const autoModel = pickNextFreeModel(runtime.models, new Set());
      if (autoModel) {
        try {
          await adapter.setModel(autoModel.id, conversationId);
          this.config?.update(adapter.id, { model: autoModel.id });
          snap.values.model = autoModel.id;
          this.publish(true);
        } catch {
          // proceed without blocking send
        }
      }
    }

    const res = await enqueuePromptDelivery({
      runtime,
      prompt,
      conversationId,
      clientMsgId,
      sendThrottleMs: this.options.sendThrottleMs,
      onOptimisticRunning: () => this.publish(),
      onDelivered: () => this.quickPoll(runtime, 800),
    });

    if (
      !res.ok &&
      isQuotaOrRateLimitError(res.error || '') &&
      typeof adapter.setModel === 'function' &&
      runtime.models.length > 0
    ) {
      const currentModel = typeof snap.values.model === 'string' ? snap.values.model : '';
      const attempted = new Set<string>(currentModel ? [currentModel] : []);
      for (let i = 0; i < 3; i++) {
        const next = pickNextFreeModel(runtime.models, attempted);
        if (!next) break;
        attempted.add(next.id);
        try {
          await adapter.setModel(next.id, conversationId);
          this.config?.update(adapter.id, { model: next.id });
          this.publish(true);
        } catch {
          continue;
        }
        const retryRes = await enqueuePromptDelivery({
          runtime,
          prompt,
          conversationId,
          clientMsgId: clientMsgId ? `${clientMsgId}_fb${i + 1}` : '',
          sendThrottleMs: this.options.sendThrottleMs,
          onOptimisticRunning: () => this.publish(),
          onDelivered: () => this.quickPoll(runtime, 800),
        });
        if (retryRes.ok) {
          return {
            ...retryRes,
            message: `Límite alcanzado — cambiado automáticamente a ${next.label}`,
          };
        }
        if (!isQuotaOrRateLimitError(retryRes.error || '')) {
          return retryRes;
        }
      }
    }
    if (!res.ok && isQuotaOrRateLimitError(res.error || '')) {
      const cross = await this.tryCrossHarnessFailover(runtime, prompt, res.error || '');
      if (cross) return cross;
    }
    return res;
  }

  private async tryCrossHarnessFailover(
    failedRuntime: HarnessRuntime,
    prompt: string,
    originalError: string,
    title?: string
  ): Promise<ActionResult | null> {
    if (!isQuotaOrRateLimitError(originalError)) return null;
    const attempted = new Set<string>([failedRuntime.adapter.id]);

    for (let i = 0; i < this.runtimes.size; i++) {
      const candidates = Array.from(this.runtimes.values()).map((r) => {
        const snap = safeConfigSnapshot(this.config, r.adapter.id);
        return {
          id: r.adapter.id,
          name: r.adapter.name,
          enabled: snap.values.enabled !== false,
          available: r.available,
        };
      });
      const next = pickNextFallbackHarness(candidates, attempted);
      if (!next) return null;
      attempted.add(next.id);

      const targetRuntime = this.runtimes.get(next.id);
      if (!targetRuntime) continue;

      try {
        const created = await targetRuntime.adapter.createConversation({ prompt, title });
        if (!created || !created.id) continue;
        const conversation = mergeConversationAnnotations(this.annotations, targetRuntime.adapter.id, {
          ...created,
          harnessId: targetRuntime.adapter.id,
          title:
            created.title?.trim() ||
            title ||
            prompt.replace(/\s+/g, ' ').trim().slice(0, 60),
          tags: Array.isArray(created.tags) ? [...created.tags] : [],
        });
        targetRuntime.previousRunStates.set(conversation.id, 'running');
        targetRuntime.optimisticRunningAt.set(conversation.id, Date.now());
        targetRuntime.conversations = [
          conversation,
          ...targetRuntime.conversations.filter((c) => c.id !== conversation.id),
        ];
        targetRuntime.selectedConversationId = conversation.id;
        targetRuntime.selectedMessages = [];
        targetRuntime.selectedMessagesFor = null;
        targetRuntime.updatedAt = Date.now();
        this.activeHarnessId = targetRuntime.adapter.id;
        this.publish(true);
        this.quickPoll(targetRuntime, 900);
        return {
          ok: true,
          message: `Límite en ${failedRuntime.adapter.name} — saltado automáticamente a ${targetRuntime.adapter.name}`,
          data: { conversation, failoverFrom: failedRuntime.adapter.id, failoverTo: targetRuntime.adapter.id },
        };
      } catch (err) {
        const msg = errorMessage(err, '');
        if (!isQuotaOrRateLimitError(msg)) {
          return {
            ok: false,
            error: `Failover a ${targetRuntime.adapter.name} falló: ${msg}`,
          };
        }
      }
    }
    return null;
  }

  private async actionCreatePrompt(payload: Record<string, unknown>): Promise<ActionResult> {
    const runtime = this.resolveRuntime(payload);
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const adapter = runtime.adapter;
    const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
    if (!prompt) {
      return { ok: false, error: `Escribe un prompt para enviar a ${adapter.name}` };
    }
    const snap = safeConfigSnapshot(this.config, adapter.id);
    if (snap.values.enabled === false) {
      return { ok: false, error: `${adapter.name} está desactivado en configuración` };
    }

    const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : undefined;
    const model = typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : undefined;
    const agent = typeof payload.agent === 'string' && payload.agent.trim() ? payload.agent.trim() : undefined;

    try {
      const created = await adapter.createConversation({ prompt, title, model, agent });
      if (!created || !created.id) {
        return { ok: false, error: `${adapter.name} no devolvió la conversación creada` };
      }
      const conversation = mergeConversationAnnotations(this.annotations, adapter.id, {
        ...created,
        harnessId: adapter.id,
        title: created.title?.trim() || title || prompt.replace(/\s+/g, ' ').trim().slice(0, 60),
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
      const errMsg = errorMessage(err, `No se pudo crear la conversación en ${adapter.name}`);
      if (
        isQuotaOrRateLimitError(errMsg) &&
        typeof adapter.setModel === 'function' &&
        runtime.models.length > 0
      ) {
        const currentModel = model || (typeof snap.values.model === 'string' ? snap.values.model : '');
        const attempted = new Set<string>(currentModel ? [currentModel] : []);
        const next = pickNextFreeModel(runtime.models, attempted);
        if (next) {
          try {
            await adapter.setModel(next.id);
            this.config?.update(adapter.id, { model: next.id });
            const created = await adapter.createConversation({
              prompt,
              title,
              model: next.id,
              agent,
            });
            if (created && created.id) {
              const conversation = mergeConversationAnnotations(this.annotations, adapter.id, {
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
                message: `Límite alcanzado — nueva conversación en ${next.label}`,
                data: { conversation },
              };
            }
          } catch {
            // fall through to original error
          }
        }
      }
      if (isQuotaOrRateLimitError(errMsg)) {
        const cross = await this.tryCrossHarnessFailover(runtime, prompt, errMsg, title);
        if (cross) return cross;
      }
      return {
        ok: false,
        error: errMsg,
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
    const key: AnnotationKey =
      action === 'toggle_pin' ? 'pinned' : action === 'toggle_star' ? 'starred' : 'archived';
    const value =
      action === 'toggle_pin'
        ? !target.pinned
        : action === 'toggle_star'
          ? !target.starred
          : typeof payload.archived === 'boolean'
            ? payload.archived
            : true;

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
        if (existing) this.annotations.set(adapter.id, id, { [key]: value });
      } else {
        this.annotations.set(adapter.id, id, { [key]: value });
      }
    } catch {
      // keep change in memory if local persistence fails
    }

    runtime.conversations = runtime.conversations.map((c) =>
      c.id === id ? { ...c, [key]: value } : c
    );
    runtime.updatedAt = Date.now();
    this.publish();
    this.quickPoll(runtime, 300);

    const message =
      action === 'toggle_pin'
        ? value ? 'Conversación fijada' : 'Desfijada'
        : action === 'toggle_star'
          ? value ? 'Marcada con estrella' : 'Sin estrella'
          : value ? 'Conversación archivada' : 'Conversación restaurada';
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

  private async actionCloseHarness(payload: Record<string, unknown>): Promise<ActionResult> {
    const runtime = this.resolveRuntime(payload);
    if (!runtime) return { ok: false, error: 'Harness no encontrado' };
    const adapter = runtime.adapter;
    try {
      adapter.dispose?.();
    } catch {
      // ignore dispose errors
    }

    const hints = adapter.getFocusHints?.();
    const procs = (hints?.processes || [])
      .map((p) => p.replace(/\.exe$/i, '').trim())
      .filter((p) => /^[a-zA-Z0-9._-]+$/.test(p));

    if (procs.length === 0) {
      runtime.available = false;
      runtime.mode = 'offline';
      runtime.detail = 'Sesión detenida';
      runtime.updatedAt = Date.now();
      this.publish(true);
      return { ok: true, message: `${adapter.name} detenido` };
    }

    if (process.platform === 'win32') {
      const { execFile } = await import('child_process');
      for (const proc of procs) {
        await new Promise<void>((resolve) => {
          execFile('taskkill', ['/IM', `${proc}.exe`, '/T', '/F'], { windowsHide: true }, () =>
            resolve()
          );
        });
      }
    }

    runtime.available = false;
    runtime.mode = 'offline';
    runtime.detail = 'Cerrado remotamente';
    runtime.updatedAt = Date.now();
    this.publish(true);
    return { ok: true, message: `${adapter.name} cerrado en el PC` };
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

    const needsReconnect = Object.keys(patch).some((k) => !RECONNECT_EXEMPT_KEYS.has(k));
    if (result.changed) {
      if (needsReconnect) {
        try {
          await adapter.reloadConfig?.();
        } catch {
          // next poll reports real state
        }
        runtime.models = [];
        runtime.agents = [];
        runtime.selectedMessagesFor = null;
      }
      runtime.updatedAt = Date.now();

      const snap = safeConfigSnapshot(this.config, adapter.id);
      if (snap.values.enabled === false) {
        resetRuntimeOnDisable(runtime);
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

    const harness = buildHarnessStatus(this.config, runtime);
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
    const requestId = extractRequestId(payload);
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

    const answer = resolveRequestAnswer(request, payload);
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

    recordDismissedRequestId(runtime, requestId);
    runtime.pendingRequests = runtime.pendingRequests.filter((r) => r.id !== requestId);
    runtime.updatedAt = Date.now();
    this.publish();

    this.quickPoll(runtime, 600);
    return { ok: true, message: formatRequestAnswerMessage(answer.kind, adapter.name) };
  }

  private actionDismissRequest(payload: Record<string, unknown>): ActionResult {
    const requestId = extractRequestId(payload);
    if (!requestId) return { ok: false, error: 'Falta ID de solicitud' };
    const found = this.findRequest(requestId, payload.harnessId);
    if (!found) {
      if (this.isRequestDismissed(requestId)) {
        return { ok: true, message: 'Solicitud ya descartada' };
      }
      return { ok: false, error: 'Solicitud no encontrada' };
    }
    const { runtime } = found;
    recordDismissedRequestId(runtime, requestId);
    runtime.pendingRequests = runtime.pendingRequests.filter((r) => r.id !== requestId);
    runtime.updatedAt = Date.now();
    this.publish();
    return { ok: true, message: 'Solicitud descartada' };
  }
}
