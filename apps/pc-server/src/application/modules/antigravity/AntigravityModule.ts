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
    subtitle: 'Conversaciones, prompts y alertas',
    icon: 'antigravity',
    accentColor: '#38bdf8',
    category: 'ai',
    capabilities: [
      'focus',
      'refresh',
      'create_prompt',
      'toggle_pin',
      'toggle_star',
      'archive',
      'dismiss_notification',
    ],
    available: true,
  };

  private state: AntigravityState = { ...INITIAL_ANTIGRAVITY_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly previousRunStates = new Map<string, AntigravityRunState>();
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
      }, 3000);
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

      // Detect RUNNING -> IDLE transitions to alert the user on the tablet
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

      this.patchState({
        apiAvailable: true,
        runningCount,
        conversations,
        lastNotification: newNotification,
        updatedAt: Date.now(),
      });
    } catch {
      this.patchState({ apiAvailable: false, updatedAt: Date.now() });
    } finally {
      this.polling = false;
    }
  }

  private async focusAntigravity(): Promise<ActionResult> {
    const byTitle = await this.windowControl.focusWindowByTitle(['Antigravity']);
    if (byTitle) return { ok: true, message: 'Antigravity al frente' };
    const byProc = await this.windowControl.focusWindowByProcess(['antigravity', 'Antigravity']);
    if (byProc) return { ok: true, message: 'Antigravity al frente' };
    return { ok: true, message: 'Antigravity abierto en el PC' };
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
            : 'API local de Antigravity no detectada en este servidor',
        };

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
          return {
            ok: false,
            error: 'Antigravity API no conectada en el servidor PC',
          };
        }

        const created = await this.antigravityPort.createConversation({
          prompt,
          title,
          model,
        });
        this.previousRunStates.set(created.id, 'RUN_STATE_RUNNING');
        await this.pollConversations();
        return {
          ok: true,
          message: `Prompt enviado a Antigravity (${model})`,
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

      default:
        return { ok: false, error: `Acción no soportada en Antigravity: ${action}` };
    }
  }
}
