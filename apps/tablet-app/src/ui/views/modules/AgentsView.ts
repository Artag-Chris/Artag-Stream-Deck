import type {
  AgentConversation,
  AgentHarnessStatus,
  AgentMessage,
  AgentPendingRequest,
  AgentsState,
} from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/agents.css';
import { AgentsConfigModal } from './agents/AgentsConfigModal';
import { AgentsMissionControl } from './agents/AgentsMissionControl';
import { buildAgentPendingCard, renderAgentMessages } from './agents/AgentsPendingCard';
import { mountAgentsQuickPrompts } from './agents/AgentsQuickPrompts';
import { renderAgentsSelectorModal } from './agents/AgentsSelectorModal';
import { attachVoiceDictation } from './agents/AgentsVoiceDictation';
import {
  escapeHtml,
  formatRelativeTime,
  harnessIcon,
  modelsForHarness,
  type AgTab,
} from './agents/agentsUtils';

export class AgentsViewController {
  private root: HTMLElement | null = null;
  private activeTab: AgTab = 'all';
  private filterQuery = '';
  private lastListSig = '';
  private lastChatSig = '';
  private lastSelectorSig = '';
  private lastPendingSig = '';
  private lastModelSig = '';
  private lastAgentSig = '';
  private currentHarnessId: string | null = null;
  private sending = false;
  private selectorOpen = true;
  private readonly configModal = new AgentsConfigModal();
  private readonly missionControl = new AgentsMissionControl();
  private voiceCleanup: (() => void) | null = null;

  mount(container: HTMLElement, store: AppStore): void {
    this.activeTab = 'all';
    this.filterQuery = '';
    this.lastListSig = '';
    this.lastChatSig = '';
    this.lastSelectorSig = '';
    this.lastPendingSig = '';
    this.lastModelSig = '';
    this.lastAgentSig = '';
    this.currentHarnessId = null;
    this.configModal.reset();
    this.sending = false;
    this.selectorOpen = !store.consumeAgentsDirectOpen();

    container.innerHTML = `
      <div class="ag-view">
        <div class="yt-subbar ag-topbar">
          <button class="back-btn" id="agBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>
          <div class="yt-brand">
            <span class="ag-logo" id="agBrandIcon">${ICONS.agents}</span>
            <span id="agBrandName">Agentes IA</span>
            <span class="np-status" id="agStatusPill">Verificando...</span>
          </div>
          <div class="yt-subbar-actions ag-topbar-actions">
            <button class="chip-btn ag-notify-chip" id="agNotifyBtn" title="Ver notificaciones y harness">
              <span class="btn-svg">${ICONS.bell}</span>
              <span id="agNotifyCount">0</span>
            </button>
            <button class="chip-btn" id="agMissionBtn" title="Ver todos los harnesses en paralelo">
              <span>Mission</span>
            </button>
            <button class="chip-btn" id="agSwitchBtn" title="Cambiar de agente / harness">
              <span class="btn-svg">${ICONS.agents}</span>
              <span>Cambiar</span>
            </button>
            <button class="chip-btn" id="agConfigBtn" title="Configurar el harness activo">
              <span class="btn-svg">${ICONS.settings}</span>
              <span>Configurar</span>
            </button>
            <button class="chip-btn" id="agSoundBtn">
              <span class="btn-svg">${ICONS.bell}</span>
              <span id="agSoundLabel">Alertas ON</span>
            </button>
            <button class="chip-btn" id="agRefreshBtn">
              <span class="btn-svg">${ICONS.refresh}</span>
              <span>Refrescar</span>
            </button>
            <button class="chip-btn" id="agFocusBtn">
              <span class="btn-svg">${ICONS.focus}</span>
              <span>Enfocar PC</span>
            </button>
          </div>
        </div>

        <div class="ag-pane-tabs" id="agPaneTabs" role="tablist">
          <button type="button" class="ag-pane-tab" data-ag-pane="list" role="tab">
            <span>Hilos</span>
            <span class="ag-pane-badge" id="agPaneRunningBadge" style="display:none;">0</span>
          </button>
          <button type="button" class="ag-pane-tab active" data-ag-pane="chat" role="tab">
            <span>Chat</span>
            <span class="ag-pane-dot" id="agPaneChatDot"></span>
          </button>
        </div>

        <div class="ag-chat-layout">
          <aside class="ag-sidebar">
            <div class="ag-filter-tabs">
              <button class="ag-ftab active" data-ag-tab="all" id="agTabAll">Todas (0)</button>
              <button class="ag-ftab" data-ag-tab="running" id="agTabRunning">Activas (0)</button>
              <button class="ag-ftab" data-ag-tab="pinned" id="agTabPinned">★ (0)</button>
              <button class="ag-ftab" data-ag-tab="archived" id="agTabArchived" title="Archivadas">📦 (0)</button>
            </div>
            <input
              type="text"
              class="ag-search-input"
              id="agFilterInput"
              placeholder="Filtrar conversaciones..."
              autocomplete="off"
            />
            <div class="ag-conv-list" id="agConvList"></div>
          </aside>

          <section class="ag-chat-panel">
            <div class="ag-chat-header">
              <div class="ag-chat-header-info">
                <span class="ag-state-dot" id="agChatDot"></span>
                <strong id="agChatTitle">Selecciona una conversación</strong>
              </div>
              <div class="ag-chat-header-actions">
                <select id="agModelSelect" class="ag-model-select" title="Modelo para el hilo seleccionado o nuevo hilo"></select>
                <select id="agAgentSelect" class="ag-model-select" title="Agente para el hilo seleccionado o nuevo hilo"></select>
                <button type="button" class="ag-mini-btn" id="agPinSelected" title="Fijar conversación">📌</button>
                <button type="button" class="ag-mini-btn" id="agStarSelected" title="Destacar con estrella">★</button>
                <button type="button" class="ag-mini-btn" id="agArchiveSelected" title="Archivar / restaurar">📦</button>
                <button type="button" class="ag-mini-btn ag-stop-btn" id="agInterruptBtn" title="Interrumpir tarea en ejecución">${ICONS.stop}</button>
              </div>
            </div>

            <div class="ag-run-banner" id="agRunBanner" style="display:none;">
              <div class="ag-run-banner-info">
                <span class="ag-run-pulse"></span>
                <span id="agRunBannerText">Ejecutando tarea en el PC…</span>
              </div>
              <button type="button" class="ag-run-stop-btn" id="agRunStopBtn">Detener</button>
            </div>

            <div class="ag-messages-scroll" id="agMessagesScroll"></div>
            <div class="ag-echo-pill" id="agEchoPill" style="display:none;"></div>
            <div class="ag-inline-pending" id="agInlinePending" style="display:none;"></div>
            <div class="ag-composer-tools">
              <div class="ag-quick-prompts" id="agQuickPrompts"></div>
              <div class="ag-composer-actions">
                <button type="button" class="ag-quick-chip ag-tool-chip" id="agVoiceBtn" title="Dictar prompt por voz">🎤 Voz</button>
                <button type="button" class="ag-quick-chip ag-tool-chip" id="agCopyLastBtn" title="Copiar última respuesta del agente">Copiar últ.</button>
                <button type="button" class="ag-quick-chip ag-tool-chip" id="agShareLastBtn" title="Enviar última respuesta a Share Hub">→ Share</button>
              </div>
            </div>

            <form class="ag-reply-bar" id="agReplyForm">
              <textarea
                id="agPromptInput"
                rows="2"
                placeholder="Escribe tu prompt para continuar la conversación en tu PC..."
                required
              ></textarea>
              <div class="ag-reply-buttons">
                <button type="submit" class="ag-send-btn" id="agSendActiveBtn" title="Envía el prompt directo al chat seleccionado">
                  <span class="btn-svg">${ICONS.send}</span>
                  <span>Enviar al Chat</span>
                </button>
                <button type="button" class="ag-force-send-btn" id="agForceSendBtn" title="Interrumpe la tarea actual y envía tu prompt inmediatamente" style="display:none;">
                  Forzar
                </button>
                <button type="button" class="ag-new-thread-btn" id="agNewThreadBtn" title="Crear una conversación nueva con este prompt">
                  + Nuevo Hilo
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>

      <div class="modal-backdrop ag-selector-backdrop" id="agSelector">
        <div class="modal ag-harness-modal">
          <div class="modal-head-row">
            <div>
              <h2>Agentes IA</h2>
              <p class="ag-harness-lead">Elige el harness con el que quieres trabajar. Puedes ajustar cada uno por separado.</p>
            </div>
            <button type="button" class="modal-btn" id="agSelectorClose">Cerrar</button>
          </div>
          <div class="ag-harness-list" id="agHarnessList"></div>
        </div>
      </div>

      <div class="modal-backdrop ag-config-backdrop" id="agConfigBackdrop"></div>
      <div class="modal-backdrop ag-mc-backdrop" id="agMissionBackdrop"></div>
    `;

    this.root = container;
    this.bindEvents(container, store);
    this.update(store);
  }

  private bindEvents(container: HTMLElement, store: AppStore): void {
    container.querySelector('#agBackBtn')?.addEventListener('click', () => store.goHome());
    const missionBackdrop = container.querySelector<HTMLElement>('#agMissionBackdrop');
    const mcCallbacks = {
      onOpenHarness: (harnessId: string) => {
        this.selectorOpen = false;
        this.closeSelector();
        void store.triggerAction('agents', 'select_harness', { harnessId });
      },
      onConfigureHarness: (harnessId: string) => {
        this.configModal.open(this.root, harnessId, store);
      },
      onClose: () => {},
    };
    container.querySelector('#agMissionBtn')?.addEventListener('click', () => {
      this.missionControl.open(missionBackdrop, store, mcCallbacks);
    });
    missionBackdrop?.addEventListener('click', (e) => {
      if (e.target === missionBackdrop) this.missionControl.close(missionBackdrop);
    });

    container.querySelector('#agSwitchBtn')?.addEventListener('click', () => this.openSelector(store));
    container.querySelector('#agNotifyBtn')?.addEventListener('click', () => this.openSelector(store));
    container.querySelector('#agSelectorClose')?.addEventListener('click', () => this.closeSelector());

    const selectorBackdrop = container.querySelector<HTMLElement>('#agSelector');
    selectorBackdrop?.addEventListener('click', (e) => {
      if (e.target === selectorBackdrop) this.closeSelector();
    });

    container.querySelector('#agSoundBtn')?.addEventListener('click', () => store.toggleSoundAlerts());

    container.querySelector('#agConfigBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      if (harness) this.configModal.open(this.root, harness.id, store);
      else store.showToast('Harness no encontrado', true);
    });

    container.querySelector('#agRefreshBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      if (harness) void store.triggerAction('agents', 'refresh', { harnessId: harness.id });
      else void store.triggerAction('agents', 'refresh');
    });

    container.querySelector('#agFocusBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      void store.triggerAction('agents', 'focus', { ...(harness ? { harnessId: harness.id } : {}) });
    });

    container.querySelector('#agPinSelected')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      const id = store.getAgentsState().selectedConversationId;
      if (harness && id) void store.triggerAction('agents', 'toggle_pin', { harnessId: harness.id, id });
    });

    container.querySelector('#agStarSelected')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      const id = store.getAgentsState().selectedConversationId;
      if (harness && id) void store.triggerAction('agents', 'toggle_star', { harnessId: harness.id, id });
    });

    container.querySelector('#agArchiveSelected')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      const ag = store.getAgentsState();
      const selected = ag.conversations.find((c) => c.id === ag.selectedConversationId);
      if (harness && selected) {
        void store.triggerAction('agents', 'archive', {
          harnessId: harness.id,
          id: selected.id,
          archived: !selected.archived,
        });
      }
    });

    const interruptCurrent = () => {
      const harness = this.getActiveHarness(store);
      const ag = store.getAgentsState();
      if (!harness || !ag.selectedConversationId) return;
      void store.triggerAction('agents', 'interrupt', {
        harnessId: harness.id,
        id: ag.selectedConversationId,
      });
    };
    container.querySelector('#agInterruptBtn')?.addEventListener('click', interruptCurrent);
    container.querySelector('#agRunStopBtn')?.addEventListener('click', interruptCurrent);

    const agViewRoot = container.querySelector<HTMLElement>('.ag-view');
    if (agViewRoot && !agViewRoot.dataset.agPane) agViewRoot.dataset.agPane = 'chat';
    container.querySelectorAll<HTMLButtonElement>('[data-ag-pane]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.agPane === 'list' ? 'list' : 'chat';
        if (agViewRoot) agViewRoot.dataset.agPane = next;
        container.querySelectorAll<HTMLButtonElement>('[data-ag-pane]').forEach((b) => {
          b.classList.toggle('active', b.dataset.agPane === next);
        });
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-ag-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn.dataset.agTab as AgTab) || 'all';
        this.lastListSig = '';
        this.update(store);
      });
    });

    const filterInput = container.querySelector<HTMLInputElement>('#agFilterInput');
    filterInput?.addEventListener('input', () => {
      this.filterQuery = filterInput.value.trim().toLowerCase();
      this.lastListSig = '';
      this.update(store);
    });

    const replyForm = container.querySelector<HTMLFormElement>('#agReplyForm');
    const promptInput = container.querySelector<HTMLTextAreaElement>('#agPromptInput');
    const quickPromptsEl = container.querySelector<HTMLElement>('#agQuickPrompts');
    if (quickPromptsEl) {
      mountAgentsQuickPrompts(quickPromptsEl, promptInput);
    }
    this.voiceCleanup?.();
    this.voiceCleanup = attachVoiceDictation(
      container.querySelector<HTMLButtonElement>('#agVoiceBtn'),
      promptInput,
      store
    );
    const getLastAssistantText = (): string => {
      const msgs = store.getAgentsState().selectedMessages;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === 'assistant' && msgs[i].text.trim()) return msgs[i].text.trim();
      }
      return '';
    };
    container.querySelector('#agCopyLastBtn')?.addEventListener('click', () => {
      const text = getLastAssistantText();
      if (!text) {
        store.showToast('No hay respuesta del agente para copiar', true);
        return;
      }
      void navigator.clipboard?.writeText(text);
      store.showToast('Última respuesta copiada');
    });
    container.querySelector('#agShareLastBtn')?.addEventListener('click', () => {
      const text = getLastAssistantText();
      if (!text) {
        store.showToast('No hay respuesta del agente para compartir', true);
        return;
      }
      void store.triggerAction('share', 'send_text', {
        title: 'Respuesta de Agente',
        text,
      });
    });

    const showEcho = (label: string, prompt: string) => {
      const echo = container.querySelector<HTMLElement>('#agEchoPill');
      if (!echo) return;
      const preview = prompt.length > 90 ? `${prompt.slice(0, 90)}…` : prompt;
      echo.textContent = `${label}: "${preview}"`;
      echo.style.display = 'block';
      setTimeout(() => {
        echo.style.display = 'none';
      }, 6000);
    };

    replyForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const harness = this.getActiveHarness(store);
      const prompt = promptInput?.value.trim() || '';
      if (!harness) {
        store.showToast('Selecciona un harness primero', true);
        return;
      }
      if (!prompt) return;
      store.enqueueAgentPrompt(prompt, harness.id, store.getAgentsState().selectedConversationId || undefined);
      showEcho('Enviado', prompt);
      if (promptInput) promptInput.value = '';
    });

    container.querySelector('#agForceSendBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      const prompt = promptInput?.value.trim() || '';
      if (!harness) {
        store.showToast('Selecciona un harness primero', true);
        return;
      }
      if (!prompt) {
        store.showToast('Escribe tu prompt antes de forzar el envío', true);
        return;
      }
      void store
        .triggerAction('agents', 'force_send', {
          harnessId: harness.id,
          conversationId: store.getAgentsState().selectedConversationId || undefined,
          prompt,
          clientMsgId: `force_${Date.now()}`,
        })
        .then((res) => {
          if (res?.ok && promptInput) {
            showEcho('Forzado', prompt);
            promptInput.value = '';
          }
        });
    });

    container.querySelector('#agNewThreadBtn')?.addEventListener('click', async () => {
      const harness = this.getActiveHarness(store);
      const prompt = promptInput?.value.trim() || '';
      if (!harness) {
        store.showToast('Selecciona un harness primero', true);
        return;
      }
      if (!prompt || this.sending) {
        store.showToast('Escribe primero el prompt arriba', true);
        return;
      }
      const modelSelect = container.querySelector<HTMLSelectElement>('#agModelSelect');
      const agentSelect = container.querySelector<HTMLSelectElement>('#agAgentSelect');
      this.sending = true;
      try {
        const res = await store.triggerAction('agents', 'create_prompt', {
          harnessId: harness.id,
          prompt,
          ...(modelSelect?.value ? { model: modelSelect.value } : {}),
          ...(agentSelect?.value ? { agent: agentSelect.value } : {}),
        });
        if (res.ok && promptInput) promptInput.value = '';
      } finally {
        this.sending = false;
      }
    });

    container.querySelector('#agModelSelect')?.addEventListener('change', (e) => {
      const harness = this.getActiveHarness(store);
      const model = (e.target as HTMLSelectElement).value;
      if (!harness || !model) return;
      const selectedId = store.getAgentsState().selectedConversationId;
      void store.triggerAction('agents', 'set_model', {
        harnessId: harness.id,
        model,
        ...(selectedId ? { conversationId: selectedId } : {}),
      });
    });

    container.querySelector('#agAgentSelect')?.addEventListener('change', (e) => {
      const harness = this.getActiveHarness(store);
      const agent = (e.target as HTMLSelectElement).value;
      if (!harness || !agent) return;
      const selectedId = store.getAgentsState().selectedConversationId;
      void store.triggerAction('agents', 'set_agent', {
        harnessId: harness.id,
        agent,
        ...(selectedId ? { conversationId: selectedId } : {}),
      });
    });
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const ag = store.getAgentsState();

    if (store.consumeAgentsDirectOpen()) {
      this.selectorOpen = false;
      this.activeTab = 'all';
      this.filterQuery = '';
      const filterInput = this.root.querySelector<HTMLInputElement>('#agFilterInput');
      if (filterInput) filterInput.value = '';
      this.lastListSig = '';
    }

    const harness = this.getActiveHarness(store);
    if ((harness?.id || null) !== this.currentHarnessId) {
      this.currentHarnessId = harness?.id || null;
      this.activeTab = 'all';
      this.filterQuery = '';
      const filterInput = this.root.querySelector<HTMLInputElement>('#agFilterInput');
      if (filterInput) filterInput.value = '';
      this.lastListSig = '';
      this.lastChatSig = '';
      this.lastPendingSig = '';
      this.lastModelSig = '';
      this.lastAgentSig = '';
    }

    const brandIcon = this.root.querySelector<HTMLElement>('#agBrandIcon');
    const brandName = this.root.querySelector<HTMLElement>('#agBrandName');
    if (brandIcon) brandIcon.innerHTML = harnessIcon(harness?.icon || harness?.id || 'agents');
    if (brandName) brandName.textContent = harness?.name || 'Agentes IA';

    this.renderTopbar(store, ag, harness);
    this.lastSelectorSig = renderAgentsSelectorModal({
      root: this.root,
      open: this.selectorOpen,
      ag,
      lastSig: this.lastSelectorSig,
      store,
      onSelectHarness: () => {
        this.selectorOpen = false;
        this.lastListSig = '';
        this.lastChatSig = '';
        this.lastPendingSig = '';
        this.lastModelSig = '';
        this.lastAgentSig = '';
        this.update(store);
      },
      onOpenConfig: (harnessId) => this.configModal.open(this.root, harnessId, store),
    });
    this.renderTabs(ag, harness);
    this.renderList(store, ag, harness);
    this.renderModels(harness);
    this.renderChat(ag, harness);
    this.renderPending(store, ag, harness);
    this.missionControl.update(this.root.querySelector<HTMLElement>('#agMissionBackdrop'), store, {
      onOpenHarness: (harnessId: string) => {
        this.selectorOpen = false;
        this.closeSelector();
        void store.triggerAction('agents', 'select_harness', { harnessId });
      },
      onConfigureHarness: (harnessId: string) => {
        this.configModal.open(this.root, harnessId, store);
      },
      onClose: () => {},
    });
    this.configModal.sync(this.root, store);
  }

  private getActiveHarness(store: AppStore): AgentHarnessStatus | null {
    const ag = store.getAgentsState();
    return ag.harnesses.find((h) => h.id === ag.activeHarnessId) || ag.harnesses[0] || null;
  }

  private openSelector(store: AppStore): void {
    this.selectorOpen = true;
    this.lastSelectorSig = '';
    this.update(store);
  }

  private closeSelector(): void {
    this.selectorOpen = false;
    this.root?.querySelector('#agSelector')?.classList.remove('open');
  }

  private renderTopbar(store: AppStore, ag: AgentsState, harness: AgentHarnessStatus | null): void {
    if (!this.root) return;
    const s = store.getState();
    const statusPill = this.root.querySelector<HTMLElement>('#agStatusPill');
    const soundLabel = this.root.querySelector<HTMLElement>('#agSoundLabel');
    const notifyCount = this.root.querySelector<HTMLElement>('#agNotifyCount');
    const configBtn = this.root.querySelector<HTMLButtonElement>('#agConfigBtn');

    if (soundLabel) soundLabel.textContent = s.soundAlertsEnabled ? 'Alertas ON' : 'Alertas OFF';
    if (configBtn) configBtn.disabled = !harness;
    if (notifyCount) {
      const count = harness
        ? ag.notifications.filter((n) => n.harnessId === harness.id).length
        : ag.notifications.length;
      notifyCount.textContent = String(count);
    }

    if (statusPill) {
      const queued = harness
        ? s.promptOutbox.filter((q) => (q.harnessId || 'antigravity') === harness.id).length
        : s.promptOutbox.length;
      if (queued > 0) {
        statusPill.textContent = `${queued} en cola`;
        statusPill.className = 'np-status warn';
      } else if (!harness) {
        statusPill.textContent = 'Sin harness';
        statusPill.className = 'np-status warn';
      } else if (!harness.enabled) {
        statusPill.textContent = 'Desactivado';
        statusPill.className = 'np-status warn';
      } else if (!harness.connected) {
        statusPill.textContent = 'Offline';
        statusPill.className = 'np-status warn';
      } else if (harness.runningCount > 0) {
        statusPill.textContent = `${harness.runningCount} ejecutando...`;
        statusPill.className = 'np-status live';
      } else {
        statusPill.textContent = 'Listo';
        statusPill.className = 'np-status paused';
      }
    }
  }

  private renderTabs(ag: AgentsState, harness: AgentHarnessStatus | null): void {
    if (!this.root) return;
    const convs = harness ? ag.conversations.filter((c) => c.harnessId === harness.id) : [];
    const active = convs.filter((c) => !c.archived);
    const running = active.filter((c) => c.runState === 'running').length;
    const pinned = active.filter((c) => c.pinned || c.starred).length;
    const archived = convs.length - active.length;

    const setTab = (selector: string, label: string, activeTab: AgTab) => {
      const el = this.root?.querySelector<HTMLElement>(selector);
      if (!el) return;
      el.textContent = label;
      el.classList.toggle('active', this.activeTab === activeTab);
    };
    setTab('#agTabAll', `Todas (${active.length})`, 'all');
    setTab('#agTabRunning', `Activas (${running})`, 'running');
    setTab('#agTabPinned', `★ (${pinned})`, 'pinned');
    setTab('#agTabArchived', `📦 (${archived})`, 'archived');
  }

  private renderList(store: AppStore, ag: AgentsState, harness: AgentHarnessStatus | null): void {
    if (!this.root) return;
    const listEl = this.root.querySelector<HTMLElement>('#agConvList');
    if (!listEl) return;

    const all = harness ? ag.conversations.filter((c) => c.harnessId === harness.id) : [];
    let list: AgentConversation[] =
      this.activeTab === 'running'
        ? all.filter((c) => !c.archived && c.runState === 'running')
        : this.activeTab === 'pinned'
          ? all.filter((c) => !c.archived && (c.pinned || c.starred))
          : this.activeTab === 'archived'
            ? all.filter((c) => c.archived)
            : all.filter((c) => !c.archived);

    if (this.filterQuery) {
      list = list.filter(
        (c) =>
          c.title.toLowerCase().includes(this.filterQuery) ||
          c.summary.toLowerCase().includes(this.filterQuery) ||
          (c.tags || []).some((t) => t.toLowerCase().includes(this.filterQuery))
      );
    }

    const sig = JSON.stringify({
      tab: this.activeTab,
      q: this.filterQuery,
      harness: harness?.id,
      connected: harness?.connected,
      enabled: harness?.enabled,
      detail: harness?.detail,
      selected: ag.selectedConversationId,
      list: list.map((c) => [c.id, c.title, c.summary, c.runState, c.pinned, c.starred, c.archived, c.updateTime, c.outcome || '']),
    });
    if (sig === this.lastListSig) return;
    this.lastListSig = sig;

    if (!harness) {
      listEl.innerHTML = `<div class="yt-results-empty">No hay harness disponibles.</div>`;
      return;
    }
    if (list.length === 0) {
      let empty = 'Sin conversaciones en esta vista';
      if (!harness.enabled) empty = `${escapeHtml(harness.name)} está desactivado. Ábrelo en Configurar para activarlo.`;
      else if (!harness.connected && all.length === 0) {
        empty = `${escapeHtml(harness.name)} no está conectado.<br/>${escapeHtml(harness.detail || '')}<br/>Puedes revisar su configuración o reintentar con Refrescar.`;
      }
      listEl.innerHTML = `<div class="yt-results-empty">${empty}</div>`;
      return;
    }

    listEl.innerHTML = '';
    for (const conv of list) {
      const isRunning = conv.runState === 'running';
      const isSelected = conv.id === ag.selectedConversationId;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'ag-conv-row' + (isRunning ? ' running' : '') + (isSelected ? ' selected' : '');
      item.innerHTML = `
        <div class="ag-conv-top">
          <span class="ag-state-dot ${isRunning ? 'running' : 'idle'}"></span>
          <strong class="ag-conv-title">${escapeHtml(conv.title)}</strong>
          <span class="ag-conv-time">${escapeHtml(formatRelativeTime(conv.updateTime))}</span>
        </div>
        <div class="ag-conv-meta-row">
          <span class="ag-conv-sum">${escapeHtml(conv.summary || (isRunning ? 'Ejecutando...' : 'Lista'))}</span>
          ${conv.pinned ? '<span class="ag-tag-mini">📌</span>' : ''}
          ${conv.starred ? '<span class="ag-tag-mini">★</span>' : ''}
          ${conv.archived ? '<span class="ag-tag-mini">📦</span>' : ''}
          ${conv.outcome === 'failed' ? '<span class="ag-tag-mini ag-outcome-failed">!</span>' : ''}
          ${conv.outcome === 'interrupted' ? '<span class="ag-tag-mini ag-outcome-interrupted">⏹</span>' : ''}
        </div>
      `;
      item.addEventListener('click', () => {
        void store.triggerAction('agents', 'select_conversation', { harnessId: harness.id, id: conv.id }, true);
        const viewRoot = this.root?.querySelector<HTMLElement>('.ag-view') || this.root;
        if (viewRoot && viewRoot.dataset.agPane === 'list') {
          viewRoot.dataset.agPane = 'chat';
          this.root?.querySelectorAll<HTMLButtonElement>('[data-ag-pane]').forEach((b) => {
            b.classList.toggle('active', b.dataset.agPane === 'chat');
          });
        }
      });
      listEl.appendChild(item);
    }
  }

  private renderModels(harness: AgentHarnessStatus | null): void {
    const modelSelect = this.root?.querySelector<HTMLSelectElement>('#agModelSelect');
    const agentSelect = this.root?.querySelector<HTMLSelectElement>('#agAgentSelect');
    if (!modelSelect || !agentSelect) return;

    const models = modelsForHarness(harness);
    const modelSig = JSON.stringify({
      h: harness?.id,
      models: models.map((m) => [m.id, m.label]),
      selected: harness?.selectedModel || '',
      cfg: harness?.config?.model || '',
    });
    if (modelSig !== this.lastModelSig) {
      this.lastModelSig = modelSig;
      if (models.length === 0) {
        modelSelect.innerHTML = '';
        modelSelect.style.display = 'none';
      } else {
        modelSelect.style.display = '';
        modelSelect.innerHTML = models
          .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
          .join('');
      }
    }
    if (models.length > 0) {
      const desired =
        (typeof harness?.selectedModel === 'string' && harness.selectedModel) ||
        (typeof harness?.config?.model === 'string' ? (harness.config.model as string) : '') ||
        models[0].id;
      if (document.activeElement !== modelSelect && modelSelect.value !== desired) {
        modelSelect.value = desired;
      }
    }

    const agentList = harness?.agents || [];
    const selectedAgent =
      (typeof harness?.selectedAgent === 'string' && harness.selectedAgent) ||
      (typeof harness?.config?.agent === 'string' ? (harness.config.agent as string) : '');
    const agentSig = JSON.stringify({ h: harness?.id, agentList, selectedAgent });
    if (agentSig !== this.lastAgentSig) {
      this.lastAgentSig = agentSig;
      const hasAgentField =
        harness?.id === 'opencode' || Boolean(harness?.fields?.some((f) => f.key === 'agent'));
      if (!harness || !hasAgentField || (agentList.length === 0 && !selectedAgent)) {
        agentSelect.innerHTML = '';
        agentSelect.style.display = 'none';
      } else {
        agentSelect.style.display = '';
        const opts: string[] = [];
        if (!selectedAgent || agentList.length === 0) {
          opts.push(`<option value="">Predeterminado</option>`);
        } else if (!agentList.includes(selectedAgent)) {
          opts.push(`<option value="${escapeHtml(selectedAgent)}">${escapeHtml(selectedAgent)} (actual)</option>`);
        }
        for (const a of agentList) opts.push(`<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`);
        agentSelect.innerHTML = opts.join('');
      }
    }
    if (agentSelect.style.display !== 'none' && agentSelect.options.length > 0) {
      if (document.activeElement !== agentSelect && agentSelect.value !== selectedAgent) {
        agentSelect.value = selectedAgent;
      }
    }
  }

  private renderChat(ag: AgentsState, harness: AgentHarnessStatus | null): void {
    if (!this.root) return;
    const chatTitle = this.root.querySelector<HTMLElement>('#agChatTitle');
    const chatDot = this.root.querySelector<HTMLElement>('#agChatDot');
    const runBanner = this.root.querySelector<HTMLElement>('#agRunBanner');
    const runBannerText = this.root.querySelector<HTMLElement>('#agRunBannerText');
    const paneChatDot = this.root.querySelector<HTMLElement>('#agPaneChatDot');
    const paneRunBadge = this.root.querySelector<HTMLElement>('#agPaneRunningBadge');
    const sendActiveLabel = this.root.querySelector<HTMLElement>('#agSendActiveBtn span:last-child');
    const pinBtn = this.root.querySelector<HTMLElement>('#agPinSelected');
    const starBtn = this.root.querySelector<HTMLElement>('#agStarSelected');
    const archiveBtn = this.root.querySelector<HTMLElement>('#agArchiveSelected');
    const interruptBtn = this.root.querySelector<HTMLElement>('#agInterruptBtn');
    const messagesEl = this.root.querySelector<HTMLElement>('#agMessagesScroll');

    const selectedConv = ag.conversations.find((c) => c.id === ag.selectedConversationId) || null;
    if (chatTitle && chatDot) {
      if (selectedConv) {
        const running = selectedConv.runState === 'running' || selectedConv.runState === 'cancelling';
        chatTitle.textContent = selectedConv.title;
        chatDot.className = `ag-state-dot ${running ? 'running' : 'idle'}`;
      } else {
        chatTitle.textContent = harness
          ? `${harness.name} — selecciona o crea una conversación`
          : 'Selecciona una conversación';
        chatDot.className = 'ag-state-dot idle';
      }
    }

    pinBtn?.classList.toggle('on', Boolean(selectedConv?.pinned));
    starBtn?.classList.toggle('on', Boolean(selectedConv?.starred));
    archiveBtn?.classList.toggle('on', Boolean(selectedConv?.archived));
    if (archiveBtn) archiveBtn.title = selectedConv?.archived ? 'Restaurar conversación' : 'Archivar conversación';
    if (pinBtn) pinBtn.style.opacity = selectedConv ? '1' : '0.4';
    if (starBtn) starBtn.style.opacity = selectedConv ? '1' : '0.4';
    if (archiveBtn) archiveBtn.style.opacity = selectedConv ? '1' : '0.4';

    const isRunning = selectedConv?.runState === 'running';
    const isCancelling = selectedConv?.runState === 'cancelling';
    if (interruptBtn) interruptBtn.style.display = isRunning || isCancelling ? '' : 'none';
    if (runBanner && runBannerText) {
      if (isRunning || isCancelling) {
        runBanner.style.display = 'flex';
        runBannerText.textContent = isCancelling
          ? 'Deteniendo tarea en curso…'
          : 'Ejecutando tarea — puedes encolar o detener';
      } else {
        runBanner.style.display = 'none';
      }
    }
    if (paneChatDot) paneChatDot.className = `ag-pane-dot ${isRunning || isCancelling ? 'running' : ''}`;
    if (paneRunBadge) {
      const totalRunning = ag.conversations.filter(
        (c) => !c.archived && (c.runState === 'running' || c.runState === 'cancelling')
      ).length;
      paneRunBadge.style.display = totalRunning > 0 ? 'inline-flex' : 'none';
      paneRunBadge.textContent = `${totalRunning}`;
    }
    if (sendActiveLabel) sendActiveLabel.textContent = isRunning ? 'Encolar' : 'Enviar al Chat';
    const forceSendBtn = this.root.querySelector<HTMLElement>('#agForceSendBtn');
    if (forceSendBtn) forceSendBtn.style.display = isRunning || isCancelling ? 'inline-flex' : 'none';

    if (!messagesEl) return;
    const msgs: AgentMessage[] = ag.selectedMessages || [];
    const chatSig = JSON.stringify({
      h: harness?.id,
      connected: harness?.connected,
      enabled: harness?.enabled,
      detail: harness?.detail,
      selected: ag.selectedConversationId,
      convTitle: selectedConv?.title || '',
      msgs: msgs.map((m) => [m.id, m.role, m.text.length, m.text.slice(0, 40)]),
    });
    if (chatSig === this.lastChatSig) return;
    this.lastChatSig = chatSig;

    renderAgentMessages(messagesEl, msgs, harness, Boolean(selectedConv));
  }

  private renderPending(store: AppStore, ag: AgentsState, harness: AgentHarnessStatus | null): void {
    if (!this.root) return;
    const box = this.root.querySelector<HTMLElement>('#agInlinePending');
    if (!box) return;

    const pending = ag.pendingRequests.filter(
      (r) => (!harness || r.harnessId === harness.id) && !store.isPromptHandled(r.id, r.harnessId)
    );
    const sig = JSON.stringify(
      pending.map((r) => [
        r.id,
        r.harnessId,
        r.kind,
        r.title,
        r.detail || '',
        r.conversationTitle || '',
        r.options.map((o) => [o.id, o.label, o.kind, o.value ?? '', o.fieldKey ?? '', o.multi ?? false]),
      ])
    );
    if (sig === this.lastPendingSig) return;
    this.lastPendingSig = sig;

    if (pending.length === 0) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }

    box.style.display = 'flex';
    box.innerHTML = '';
    for (const req of pending) box.appendChild(buildAgentPendingCard(req, store));
  }
}
