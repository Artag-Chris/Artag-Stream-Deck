import {
  INITIAL_ANTIGRAVITY_STATE,
  type ActionResult,
  type AntigravityActionType,
  type AntigravityRunState,
  type AntigravityState,
  type ModuleDescriptor,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';
import type { AntigravityPort } from '../../../domain/ports/out/AntigravityPort.js';

export class AntigravityModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'antigravity',
    name: 'Antigravity',
    subtitle: 'Chat en vivo, prompts y alertas',
    icon: 'antigravity',
    accentColor: '#38bdf8',
    category: 'ai',
    capabilities: [
      'focus',
      'refresh',
      'select_conversation',
      'send_to_active_window',
      'create_prompt',
      'toggle_pin',
      'toggle_star',
      'archive',
      'dismiss_notification',
      'respond_pending_prompt',
    ],
    available: true,
  };

  private state: AntigravityState = { ...INITIAL_ANTIGRAVITY_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly previousRunStates = new Map<string, AntigravityRunState>();
  private readonly dismissedPromptIds = new Set<string>();
  private readonly processedClientMsgIds = new Set<string>();
  private sendChain: Promise<void> = Promise.resolve();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(
    private readonly windowControl: WindowControlPort,
    private readonly antigravityPort: AntigravityPort,
    enableAutoPoll = true
  ) {
    if (enableAutoPoll) {
      this.pollConversations().catch(() => {});
      this.pollTimer = setInterval(() => {
        this.pollConversations().catch(() => {});
      }, 1500);
    }
  }

  getState(): AntigravityState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private patchState(partial: Partial<AntigravityState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  async pollConversations(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      if (!this.antigravityPort.isApiConfigured()) {
        if (this.state.apiAvailable) {
          this.patchState({ apiAvailable: false, updatedAt: Date.now() });
        }
        return;
      }

      const conversations = await this.antigravityPort.listConversations(30);
      let newNotification = this.state.lastNotification;

      for (const conv of conversations) {
        const prev = this.previousRunStates.get(conv.id);
        if (prev === 'RUN_STATE_RUNNING' && conv.runState === 'RUN_STATE_IDLE') {
          newNotification = {
            id: `ag_${Date.now()}_${conv.id.slice(0, 6)}`,
            conversationId: conv.id,
            title: conv.title || conv.summary || 'Tarea de Antigravity',
            finishedAt: Date.now(),
          };
        }
        this.previousRunStates.set(conv.id, conv.runState);
      }

      const runningCount = conversations.filter((c) => c.runState === 'RUN_STATE_RUNNING').length;

      let selectedId = this.state.selectedConversationId;
      if (!selectedId || !conversations.some((c) => c.id === selectedId)) {
        selectedId = conversations[0]?.id ?? null;
      }

      const selectedMessages = selectedId
        ? await this.antigravityPort.getConversationMessages(selectedId, 25)
        : [];

      let pendingPrompt = null;
      if (this.antigravityPort.getPendingPrompt) {
        const candidates = conversations.slice(0, 3);
        for (const conv of candidates) {
          const detected = await this.antigravityPort.getPendingPrompt(
            conv.id,
            conv.title || 'Antigravity'
          );
          if (detected && !this.dismissedPromptIds.has(detected.id)) {
            pendingPrompt = detected;
            break;
          }
        }
      }

      this.patchState({
        apiAvailable: true,
        runningCount,
        conversations,
        selectedConversationId: selectedId,
        selectedMessages,
        lastNotification: newNotification,
        pendingPrompt,
        updatedAt: Date.now(),
      });
    } catch {
      this.patchState({ apiAvailable: false, updatedAt: Date.now() });
    } finally {
      this.polling = false;
    }
  }

  private async focusAntigravity(): Promise<ActionResult> {
    const byProc = await this.windowControl.focusWindowByProcess(['Antigravity', 'antigravity']);
    if (byProc) return { ok: true, message: 'Antigravity al frente' };
    const byTitle = await this.windowControl.focusWindowByTitle(['Antigravity']);
    if (byTitle) return { ok: true, message: 'Antigravity al frente' };
    return { ok: true, message: 'Antigravity enfocado' };
  }

  async onOpen(): Promise<ActionResult> {
    const res = await this.focusAntigravity();
    await this.pollConversations();
    return res;
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const agAction = action as AntigravityActionType;

    switch (agAction) {
      case 'focus':
        return this.focusAntigravity();

      case 'refresh':
        await this.pollConversations();
        return {
          ok: true,
          message: this.state.apiAvailable
            ? `${this.state.conversations.length} conversaciones (${this.state.runningCount} activas)`
            : 'API local de Antigravity no detectada',
        };

      case 'select_conversation': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) return { ok: false, error: 'Falta ID de conversación' };
        const messages = await this.antigravityPort.getConversationMessages(id, 25);
        this.patchState({
          selectedConversationId: id,
          selectedMessages: messages,
          updatedAt: Date.now(),
        });
        return { ok: true };
      }

      case 'send_to_active_window': {
        const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
        const clientMsgId = typeof payload.clientMsgId === 'string' ? payload.clientMsgId.trim() : '';
        if (!prompt) {
          return { ok: false, error: 'Escribe un mensaje para enviar' };
        }
        if (clientMsgId && this.processedClientMsgIds.has(clientMsgId)) {
          return { ok: true, message: 'Prompt ya entregado (deduplicado)' };
        }

        // Cola secuencial FIFO: garantiza orden estricto sin pisar el portapapeles ni el foco
        let deliveryError: Error | null = null;
        const job = this.sendChain.then(async () => {
          try {
            if (clientMsgId && this.processedClientMsgIds.has(clientMsgId)) return;
            await this.focusAntigravity();
            await this.antigravityPort.sendPromptToActiveWindow(prompt);
            if (clientMsgId) {
              this.processedClientMsgIds.add(clientMsgId);
              if (this.processedClientMsgIds.size > 200) {
                const first = this.processedClientMsgIds.values().next().value;
                if (first) this.processedClientMsgIds.delete(first);
              }
            }
            await new Promise((r) => setTimeout(r, 350));
          } catch (err) {
            deliveryError = err instanceof Error ? err : new Error(String(err));
          }
        });
        this.sendChain = job.catch(() => {});
        await job;

        if (deliveryError) {
          return { ok: false, error: (deliveryError as Error).message };
        }

        setTimeout(() => {
          this.pollConversations().catch(() => {});
        }, 1200);
        return { ok: true, message: '✓ Prompt recibido y entregado en orden' };
      }

      case 'create_prompt': {
        const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
        const title = typeof payload.title === 'string' ? payload.title.trim() : undefined;
        const modelRaw = typeof payload.model === 'string' ? payload.model : 'flash';
        const model =
          modelRaw === 'pro' || modelRaw === 'flash_lite' || modelRaw === 'flash'
            ? modelRaw
            : 'flash';

        if (!prompt) {
          return { ok: false, error: 'Escribe un prompt para enviar a Antigravity' };
        }
        if (!this.antigravityPort.isApiConfigured()) {
          return { ok: false, error: 'Antigravity API no conectada en el servidor PC' };
        }

        const created = await this.antigravityPort.createConversation({
          prompt,
          title,
          model,
        });
        this.previousRunStates.set(created.id, 'RUN_STATE_RUNNING');
        this.patchState({ selectedConversationId: created.id });
        await this.pollConversations();
        return {
          ok: true,
          message: `Nueva conversación creada (${model})`,
          data: { conversation: created },
        };
      }

      case 'toggle_pin': {
        const id = typeof payload.id === 'string' ? payload.id : '';
        const target = this.state.conversations.find((c) => c.id === id);
        if (!target) return { ok: false, error: 'Conversación no encontrada' };
        await this.antigravityPort.updateConversation(id, { pinned: !target.pinned });
        await this.pollConversations();
        return { ok: true, message: target.pinned ? 'Desfijada' : 'Conversación fijada' };
      }

      case 'toggle_star': {
        const id = typeof payload.id === 'string' ? payload.id : '';
        const target = this.state.conversations.find((c) => c.id === id);
        if (!target) return { ok: false, error: 'Conversación no encontrada' };
        await this.antigravityPort.updateConversation(id, { starred: !target.starred });
        await this.pollConversations();
        return { ok: true, message: target.starred ? 'Sin estrella' : 'Marcada con estrella' };
      }

      case 'archive': {
        const id = typeof payload.id === 'string' ? payload.id : '';
        if (!id) return { ok: false, error: 'Falta ID de conversación' };
        await this.antigravityPort.updateConversation(id, { archived: true });
        await this.pollConversations();
        return { ok: true, message: 'Conversación archivada' };
      }

      case 'dismiss_notification':
        this.patchState({ lastNotification: null, updatedAt: Date.now() });
        return { ok: true, message: 'Alerta cerrada' };

      case 'respond_pending_prompt': {
        const promptId = typeof payload.promptId === 'string' ? payload.promptId : '';
        const kindRaw = typeof payload.kind === 'string' ? payload.kind : 'focus_pc';
        const value = typeof payload.value === 'string' ? payload.value : undefined;
        const kind =
          kindRaw === 'approve' || kindRaw === 'deny' || kindRaw === 'choice' || kindRaw === 'focus_pc'
            ? kindRaw
            : 'focus_pc';

        // Garantía de un solo uso por comando (bloquea doble clic o reenvíos)
        if (promptId && this.dismissedPromptIds.has(promptId)) {
          return { ok: true, message: 'Este comando ya fue respondido anteriormente' };
        }
        if (promptId) {
          this.dismissedPromptIds.add(promptId);
        }
        this.patchState({ pendingPrompt: null, updatedAt: Date.now() });

        if (this.antigravityPort.respondPendingPrompt) {
          await this.antigravityPort.respondPendingPrompt(kind, value);
        }
        setTimeout(() => {
          this.pollConversations().catch(() => {});
        }, 1200);

        return {
          ok: true,
          message:
            kind === 'approve'
              ? 'Comando aprobado en el PC'
              : kind === 'deny'
                ? 'Comando rechazado'
                : kind === 'choice'
                  ? 'Opción enviada a Antigravity'
                  : 'Ventana de Antigravity enfocada',
        };
      }

      default:
        return { ok: false, error: `Acción no soportada en Antigravity: ${action}` };
    }
  }
}
