import type {
  AgentConversation,
  AgentHarnessConfigField,
  AgentHarnessConfigValue,
  AgentHarnessStatus,
  AgentMessage,
  AgentModelOption,
  AgentPendingRequest,
  AgentRequestOption,
  AgentsState,
} from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/agents.css';

type AgTab = 'all' | 'running' | 'pinned' | 'archived';

const FALLBACK_ANTIGRAVITY_MODELS: AgentModelOption[] = [
  { id: 'helium_medium', label: 'Gemini Helium (Medium)' },
  { id: 'helium_high', label: 'Gemini Helium (High)' },
  { id: 'helium_low', label: 'Gemini Helium (Low)' },
  { id: 'neon_medium', label: 'Gemini Neon (Medium)' },
  { id: 'neon_high', label: 'Gemini Neon (High)' },
  { id: 'carbon_medium', label: 'Gemini Carbon (Medium)' },
  { id: 'carbon_high', label: 'Gemini Carbon (High)' },
  { id: 'orchestrator_neon', label: 'Orchestrator (Neon)' },
  { id: 'orchestrator_carbon', label: 'Orchestrator (Carbon)' },
  { id: 'flash', label: 'Flash' },
  { id: 'pro', label: 'Pro' },
  { id: 'flash_lite', label: 'Lite' },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMessageHtml(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br/>');
}

function formatRelativeTime(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'ahora';
  if (diffMin < 60) return `${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function harnessIcon(iconOrId: string): string {
  return (ICONS as Record<string, string>)[iconOrId] || ICONS.agents;
}

function requestKindLabel(kind: AgentPendingRequest['kind']): string {
  switch (kind) {
    case 'command_approval':
      return 'Comando pendiente';
    case 'question':
      return 'Pregunta';
    case 'permission':
      return 'Permiso';
    case 'queued_message':
      return 'Mensaje en cola';
    default:
      return 'Solicitud';
  }
}

function harnessStatus(h: AgentHarnessStatus): { label: string; cls: string } {
  if (!h.enabled) return { label: 'Desactivado', cls: 'warn' };
  if (h.runningCount > 0) return { label: `${h.runningCount} ejecutando...`, cls: 'live' };
  if (!h.connected) return { label: 'Offline', cls: 'warn' };
  return { label: 'Listo', cls: 'paused' };
}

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
  private configHarnessId: string | null = null;
  private configCleared = new Set<string>();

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
    this.configHarnessId = null;
    this.configCleared.clear();
    this.sending = false;

    // Si venimos de una alerta/notificación abrimos directo el workspace del harness.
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
            <span>💬 Hilos</span>
            <span class="ag-pane-badge" id="agPaneRunningBadge" style="display:none;">0</span>
          </button>
          <button type="button" class="ag-pane-tab active" data-ag-pane="chat" role="tab">
            <span>🤖 Chat</span>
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
                <span id="agRunBannerText">⚡ Ejecutando tarea en el PC…</span>
              </div>
              <button type="button" class="ag-run-stop-btn" id="agRunStopBtn">⏹ Detener</button>
            </div>

            <div class="ag-messages-scroll" id="agMessagesScroll"></div>

            <div class="ag-echo-pill" id="agEchoPill" style="display:none;"></div>

            <div class="ag-inline-pending" id="agInlinePending" style="display:none;"></div>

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
                  ⚡ Forzar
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
    `;

    this.root = container;

    container.querySelector('#agBackBtn')?.addEventListener('click', () => store.goHome());
    container.querySelector('#agSwitchBtn')?.addEventListener('click', () => this.openSelector(store));
    container.querySelector('#agNotifyBtn')?.addEventListener('click', () => this.openSelector(store));
    container.querySelector('#agSelectorClose')?.addEventListener('click', () => this.closeSelector(store));

    const selectorBackdrop = container.querySelector<HTMLElement>('#agSelector');
    selectorBackdrop?.addEventListener('click', (e) => {
      if (e.target === selectorBackdrop) this.closeSelector(store);
    });

    container.querySelector('#agSoundBtn')?.addEventListener('click', () => store.toggleSoundAlerts());

    container.querySelector('#agConfigBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      if (harness) this.openConfigModal(harness.id, store);
      else store.showToast('Harness no encontrado', true);
    });

    container.querySelector('#agRefreshBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      if (harness) {
        void store.triggerAction('agents', 'refresh', { harnessId: harness.id });
      } else {
        void store.triggerAction('agents', 'refresh');
      }
    });

    container.querySelector('#agFocusBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      void store.triggerAction('agents', 'focus', {
        ...(harness ? { harnessId: harness.id } : {}),
      });
    });

    container.querySelector('#agPinSelected')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      const id = store.getAgentsState().selectedConversationId;
      if (harness && id) {
        void store.triggerAction('agents', 'toggle_pin', { harnessId: harness.id, id });
      }
    });

    container.querySelector('#agStarSelected')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      const id = store.getAgentsState().selectedConversationId;
      if (harness && id) {
        void store.triggerAction('agents', 'toggle_star', { harnessId: harness.id, id });
      }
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

    container.querySelector('#agInterruptBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      const ag = store.getAgentsState();
      if (!harness || !ag.selectedConversationId) {
        store.showToast('Selecciona una conversación activa', true);
        return;
      }
      void store.triggerAction('agents', 'interrupt', {
        harnessId: harness.id,
        id: ag.selectedConversationId,
      });
    });

    container.querySelector('#agRunStopBtn')?.addEventListener('click', () => {
      const harness = this.getActiveHarness(store);
      const ag = store.getAgentsState();
      if (!harness || !ag.selectedConversationId) return;
      void store.triggerAction('agents', 'interrupt', {
        harnessId: harness.id,
        id: ag.selectedConversationId,
      });
    });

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
    const newThreadBtn = container.querySelector<HTMLButtonElement>('#agNewThreadBtn');

    replyForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const harness = this.getActiveHarness(store);
      const prompt = promptInput?.value.trim() || '';
      if (!harness) {
        store.showToast('Selecciona un harness primero', true);
        return;
      }
      if (!prompt) return;
      const selectedId = store.getAgentsState().selectedConversationId;
      store.enqueueAgentPrompt(prompt, harness.id, selectedId || undefined);
      const echo = container.querySelector<HTMLElement>('#agEchoPill');
      if (echo) {
        const preview = prompt.length > 90 ? `${prompt.slice(0, 90)}…` : prompt;
        echo.textContent = `✓ Enviado: "${preview}"`;
        echo.style.display = 'block';
        setTimeout(() => {
          echo.style.display = 'none';
        }, 6000);
      }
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
      const selectedId = store.getAgentsState().selectedConversationId;
      void store
        .triggerAction('agents', 'force_send', {
          harnessId: harness.id,
          conversationId: selectedId || undefined,
          prompt,
          clientMsgId: `force_${Date.now()}`,
        })
        .then((res) => {
          if (res?.ok && promptInput) {
            const echo = container.querySelector<HTMLElement>('#agEchoPill');
            if (echo) {
              const preview = prompt.length > 90 ? `${prompt.slice(0, 90)}…` : prompt;
              echo.textContent = `⚡ Forzado: "${preview}"`;
              echo.style.display = 'block';
              setTimeout(() => {
                echo.style.display = 'none';
              }, 6000);
            }
            promptInput.value = '';
          }
        });
    });

    newThreadBtn?.addEventListener('click', async () => {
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
        if (res.ok && promptInput) {
          promptInput.value = '';
        }
      } finally {
        this.sending = false;
      }
    });

    container.querySelector('#agModelSelect')?.addEventListener('change', (e) => {
      const harness = this.getActiveHarness(store);
      if (!harness) return;
      const model = (e.target as HTMLSelectElement).value;
      if (!model) return;
      const selectedId = store.getAgentsState().selectedConversationId;
      void store.triggerAction('agents', 'set_model', {
        harnessId: harness.id,
        model,
        ...(selectedId ? { conversationId: selectedId } : {}),
      });
    });

    container.querySelector('#agAgentSelect')?.addEventListener('change', (e) => {
      const harness = this.getActiveHarness(store);
      if (!harness) return;
      const agent = (e.target as HTMLSelectElement).value;
      if (!agent) return;
      const selectedId = store.getAgentsState().selectedConversationId;
      void store.triggerAction('agents', 'set_agent', {
        harnessId: harness.id,
        agent,
        ...(selectedId ? { conversationId: selectedId } : {}),
      });
    });

    this.update(store);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const s = store.getState();
    const ag = store.getAgentsState();

    // Cuando se abre desde una alerta/notificación, cerramos el selector y mostramos el workspace.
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
    this.renderSelector(store, ag);
    this.renderTabs(ag, harness);
    this.renderList(store, ag, harness);
    this.renderModels(harness);
    this.renderChat(store, ag, harness);
    this.renderPending(store, ag, harness);
    this.syncConfigModal(store);
  }

  private getActiveHarness(store: AppStore): AgentHarnessStatus | null {
    const ag = store.getAgentsState();
    return (
      ag.harnesses.find((h) => h.id === ag.activeHarnessId) ||
      ag.harnesses[0] ||
      null
    );
  }

  private openSelector(store: AppStore): void {
    this.selectorOpen = true;
    this.lastSelectorSig = '';
    this.update(store);
  }

  private closeSelector(store: AppStore): void {
    this.selectorOpen = false;
    this.root?.querySelector('#agSelector')?.classList.remove('open');
    if (store) {
      // el selector puede cerrarse dejando el workspace del harness activo
    }
  }

  private renderTopbar(store: AppStore, ag: AgentsState, harness: AgentHarnessStatus | null): void {
    if (!this.root) return;
    const s = store.getState();
    const statusPill = this.root.querySelector<HTMLElement>('#agStatusPill');
    const soundLabel = this.root.querySelector<HTMLElement>('#agSoundLabel');
    const notifyCount = this.root.querySelector<HTMLElement>('#agNotifyCount');
    const configBtn = this.root.querySelector<HTMLButtonElement>('#agConfigBtn');

    if (soundLabel) {
      soundLabel.textContent = s.soundAlertsEnabled ? 'Alertas ON' : 'Alertas OFF';
    }
    if (configBtn) {
      configBtn.disabled = !harness;
    }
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
        statusPill.textContent = `⏳ ${queued} en cola`;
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

  private renderSelector(store: AppStore, ag: AgentsState): void {
    if (!this.root) return;
    const backdrop = this.root.querySelector<HTMLElement>('#agSelector');
    if (!backdrop) return;
    backdrop.classList.toggle('open', this.selectorOpen);
    if (!this.selectorOpen) return;

    const listEl = this.root.querySelector<HTMLElement>('#agHarnessList');
    if (!listEl) return;

    const sig = JSON.stringify({
      active: ag.activeHarnessId,
      harnesses: ag.harnesses.map((h) => ({
        id: h.id,
        name: h.name,
        subtitle: h.subtitle,
        icon: h.icon,
        enabled: h.enabled,
        available: h.available,
        connected: h.connected,
        mode: h.mode,
        detail: h.detail,
        runningCount: h.runningCount,
        conversationCount: h.conversationCount,
        selectedModel: h.selectedModel,
        selectedAgent: h.selectedAgent,
        notifications: ag.notifications.filter((n) => n.harnessId === h.id).length,
        pending: ag.pendingRequests.filter((r) => r.harnessId === h.id).length,
      })),
    });
    if (sig === this.lastSelectorSig) return;
    this.lastSelectorSig = sig;

    if (ag.harnesses.length === 0) {
      listEl.innerHTML = `<div class="yt-results-empty">No hay harness configurados. Revisa la configuración del servidor.</div>`;
      return;
    }

    listEl.innerHTML = '';
    for (const h of ag.harnesses) {
      const st = harnessStatus(h);
      const isActive = h.id === ag.activeHarnessId;
      const notifCount = ag.notifications.filter((n) => n.harnessId === h.id).length;
      const pendingCount = ag.pendingRequests.filter((r) => r.harnessId === h.id).length;
      const modelLabel = this.modelLabel(h, h.selectedModel);

      const card = document.createElement('div');
      card.className =
        'ag-harness-card' +
        (isActive ? ' active' : '') +
        (!h.enabled ? ' disabled' : '') +
        (!h.connected && h.enabled ? ' offline' : '');
      card.innerHTML = `
        <div class="ag-harness-top">
          <span class="ag-harness-icon">${harnessIcon(h.icon || h.id)}</span>
          <div class="ag-harness-info">
            <div class="ag-harness-name-row">
              <strong>${escapeHtml(h.name)}</strong>
              <span class="np-status ${st.cls}">${escapeHtml(st.label)}</span>
              ${isActive ? '<span class="ag-current-chip">Actual</span>' : ''}
            </div>
            <span class="ag-harness-sub">${escapeHtml(h.subtitle || '')}</span>
          </div>
        </div>
        <div class="ag-harness-detail">${escapeHtml(h.detail || '')}</div>
        <div class="ag-harness-stats">
          <span class="ag-stat">⚡ ${h.runningCount} activa${h.runningCount === 1 ? '' : 's'}</span>
          <span class="ag-stat">💬 ${h.conversationCount} chat${h.conversationCount === 1 ? '' : 's'}</span>
          ${modelLabel ? `<span class="ag-stat">🧠 ${escapeHtml(modelLabel)}</span>` : ''}
          ${h.selectedAgent ? `<span class="ag-stat">🛠️ ${escapeHtml(h.selectedAgent)}</span>` : ''}
          ${notifCount > 0 ? `<span class="ag-stat warn">🔔 ${notifCount}</span>` : ''}
          ${pendingCount > 0 ? `<span class="ag-stat warn">⚡ ${pendingCount} pendiente${pendingCount === 1 ? '' : 's'}</span>` : ''}
        </div>
        <div class="ag-harness-actions">
          <button type="button" class="modal-btn primary" data-ag-open="${escapeHtml(h.id)}">Abrir</button>
          <button type="button" class="modal-btn" data-ag-config="${escapeHtml(h.id)}">Configurar</button>
        </div>
      `;
      card
        .querySelector<HTMLButtonElement>('[data-ag-open]')
        ?.addEventListener('click', () => {
          this.selectorOpen = false;
          this.lastListSig = '';
          this.lastChatSig = '';
          this.lastPendingSig = '';
          this.lastModelSig = '';
          this.lastAgentSig = '';
          void store.triggerAction('agents', 'select_harness', { harnessId: h.id });
          this.update(store);
        });
      card
        .querySelector<HTMLButtonElement>('[data-ag-config]')
        ?.addEventListener('click', () => this.openConfigModal(h.id, store));
      listEl.appendChild(card);
    }
  }

  private modelLabel(h: AgentHarnessStatus, value: string): string {
    if (!value) return '';
    const found = h.models?.find((m) => m.id === value);
    if (found) return found.label;
    if (h.id === 'antigravity') {
      const fallback = FALLBACK_ANTIGRAVITY_MODELS.find((m) => m.id === value);
      if (fallback) return fallback.label;
    }
    return value;
  }

  private renderTabs(ag: AgentsState, harness: AgentHarnessStatus | null): void {
    if (!this.root) return;
    const convs = harness ? ag.conversations.filter((c) => c.harnessId === harness.id) : [];
    const active = convs.filter((c) => !c.archived);
    const running = active.filter((c) => c.runState === 'running').length;
    const pinned = active.filter((c) => c.pinned || c.starred).length;
    const archived = convs.length - active.length;

    const tabAll = this.root.querySelector<HTMLElement>('#agTabAll');
    const tabRunning = this.root.querySelector<HTMLElement>('#agTabRunning');
    const tabPinned = this.root.querySelector<HTMLElement>('#agTabPinned');
    const tabArchived = this.root.querySelector<HTMLElement>('#agTabArchived');

    if (tabAll) {
      tabAll.textContent = `Todas (${active.length})`;
      tabAll.classList.toggle('active', this.activeTab === 'all');
    }
    if (tabRunning) {
      tabRunning.textContent = `Activas (${running})`;
      tabRunning.classList.toggle('active', this.activeTab === 'running');
    }
    if (tabPinned) {
      tabPinned.textContent = `★ (${pinned})`;
      tabPinned.classList.toggle('active', this.activeTab === 'pinned');
    }
    if (tabArchived) {
      tabArchived.textContent = `📦 (${archived})`;
      tabArchived.classList.toggle('active', this.activeTab === 'archived');
    }
  }

  private renderList(
    store: AppStore,
    ag: AgentsState,
    harness: AgentHarnessStatus | null
  ): void {
    if (!this.root) return;
    const listEl = this.root.querySelector<HTMLElement>('#agConvList');
    if (!listEl) return;

    const all = harness ? ag.conversations.filter((c) => c.harnessId === harness.id) : [];
    let list: AgentConversation[] = all;
    if (this.activeTab === 'running') {
      list = list.filter((c) => !c.archived && c.runState === 'running');
    } else if (this.activeTab === 'pinned') {
      list = list.filter((c) => !c.archived && (c.pinned || c.starred));
    } else if (this.activeTab === 'archived') {
      list = list.filter((c) => c.archived);
    } else {
      list = list.filter((c) => !c.archived);
    }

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
      list: list.map((c) => [
        c.id,
        c.title,
        c.summary,
        c.runState,
        c.pinned,
        c.starred,
        c.archived,
        c.updateTime,
        c.outcome || '',
      ]),
    });
    if (sig === this.lastListSig) return;
    this.lastListSig = sig;

    if (!harness) {
      listEl.innerHTML = `<div class="yt-results-empty">No hay harness disponibles.</div>`;
      return;
    }
    if (list.length === 0) {
      let empty = 'Sin conversaciones en esta vista';
      if (!harness.enabled) {
        empty = `${escapeHtml(harness.name)} está desactivado. Ábrelo en Configurar para activarlo.`;
      } else if (!harness.connected && all.length === 0) {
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
      item.className =
        'ag-conv-row' + (isRunning ? ' running' : '') + (isSelected ? ' selected' : '');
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
          ${conv.outcome === 'failed' ? '<span class="ag-tag-mini ag-outcome-failed">⚠️</span>' : ''}
          ${conv.outcome === 'interrupted' ? '<span class="ag-tag-mini ag-outcome-interrupted">⏹️</span>' : ''}
        </div>
      `;
      item.addEventListener('click', () => {
        void store.triggerAction(
          'agents',
          'select_conversation',
          { harnessId: harness.id, id: conv.id },
          true
        );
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

  private modelsFor(harness: AgentHarnessStatus | null): AgentModelOption[] {
    if (!harness) return [];
    if (harness.models && harness.models.length > 0) return harness.models;
    if (harness.id === 'antigravity') return FALLBACK_ANTIGRAVITY_MODELS;
    const cfgModel = harness.config?.model;
    if (typeof cfgModel === 'string' && cfgModel) {
      return [{ id: cfgModel, label: cfgModel }];
    }
    return [];
  }

  private renderModels(harness: AgentHarnessStatus | null): void {
    const modelSelect = this.root?.querySelector<HTMLSelectElement>('#agModelSelect');
    const agentSelect = this.root?.querySelector<HTMLSelectElement>('#agAgentSelect');
    if (!modelSelect || !agentSelect) return;

    const models = this.modelsFor(harness);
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
          .map(
            (m) =>
              `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`
          )
          .join('');
      }
    }
    if (modelSelect && models.length > 0) {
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
        harness?.id === 'opencode' ||
        Boolean(harness?.fields?.some((f) => f.key === 'agent'));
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
        for (const a of agentList) {
          opts.push(`<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`);
        }
        agentSelect.innerHTML = opts.join('');
      }
    }
    if (agentSelect && agentSelect.style.display !== 'none' && agentSelect.options.length > 0) {
      if (document.activeElement !== agentSelect && agentSelect.value !== selectedAgent) {
        agentSelect.value = selectedAgent;
      }
    }
  }

  private renderChat(store: AppStore, ag: AgentsState, harness: AgentHarnessStatus | null): void {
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

    const selectedConv =
      ag.conversations.find((c) => c.id === ag.selectedConversationId) || null;

    if (chatTitle && chatDot) {
      if (selectedConv) {
        const running = selectedConv.runState === 'running';
        const cancelling = selectedConv.runState === 'cancelling';
        chatTitle.textContent = selectedConv.title;
        chatDot.className = `ag-state-dot ${running || cancelling ? 'running' : 'idle'}`;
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
    if (interruptBtn) {
      interruptBtn.style.display =
        selectedConv && (selectedConv.runState === 'running' || selectedConv.runState === 'cancelling')
          ? ''
          : 'none';
    }
    const isRunning = selectedConv?.runState === 'running';
    const isCancelling = selectedConv?.runState === 'cancelling';
    if (runBanner && runBannerText) {
      if (isRunning || isCancelling) {
        runBanner.style.display = 'flex';
        runBannerText.textContent = isCancelling
          ? '⏹ Deteniendo tarea en curso…'
          : '⚡ Ejecutando tarea — puedes encolar o detener';
      } else {
        runBanner.style.display = 'none';
      }
    }
    if (paneChatDot) {
      paneChatDot.className = `ag-pane-dot ${isRunning || isCancelling ? 'running' : ''}`;
    }
    if (paneRunBadge) {
      const totalRunning = ag.conversations.filter(
        (c) => !c.archived && (c.runState === 'running' || c.runState === 'cancelling'),
      ).length;
      paneRunBadge.style.display = totalRunning > 0 ? 'inline-flex' : 'none';
      paneRunBadge.textContent = `${totalRunning} ⚡`;
    }
    if (sendActiveLabel) {
      sendActiveLabel.textContent = isRunning ? 'Encolar' : 'Enviar al Chat';
    }
    const forceSendBtn = this.root.querySelector<HTMLElement>('#agForceSendBtn');
    if (forceSendBtn) {
      forceSendBtn.style.display = isRunning || isCancelling ? 'inline-flex' : 'none';
    }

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

    if (!harness) {
      messagesEl.innerHTML = `<div class="yt-results-empty">No hay harness disponibles.</div>`;
      return;
    }
    if (msgs.length === 0) {
      let empty = 'Selecciona una conversación de la izquierda o escribe un prompt abajo para enviar o crear un hilo nuevo.';
      if (!harness.enabled) {
        empty = `${escapeHtml(harness.name)} está desactivado en configuración.`;
      } else if (!harness.connected) {
        empty = `${escapeHtml(harness.name)} no está conectado ahora mismo.<br/>${escapeHtml(harness.detail || '')}`;
      } else if (selectedConv) {
        empty = 'Sin mensajes recientes en esta conversación. Escribe abajo para continuar.';
      }
      messagesEl.innerHTML = `<div class="yt-results-empty">${empty}</div>`;
      return;
    }

    messagesEl.innerHTML = '';
    for (const m of msgs) {
      const bubble = document.createElement('div');
      bubble.className = `ag-bubble ${m.role}`;
      const sender = m.role === 'user' ? 'Tú' : harness.name;
      bubble.innerHTML = `
        <div class="ag-bubble-head">${escapeHtml(sender)}</div>
        <div class="ag-bubble-body">${formatMessageHtml(m.text)}</div>
      `;
      messagesEl.appendChild(bubble);
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  private renderPending(store: AppStore, ag: AgentsState, harness: AgentHarnessStatus | null): void {
    if (!this.root) return;
    const box = this.root.querySelector<HTMLElement>('#agInlinePending');
    if (!box) return;

    const pending = ag.pendingRequests.filter(
      (r) =>
        (!harness || r.harnessId === harness.id) &&
        !store.isPromptHandled(r.id, r.harnessId)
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
    for (const req of pending) {
      box.appendChild(this.buildPendingCard(req, store));
    }
  }

  private buildPendingCard(req: AgentPendingRequest, store: AppStore): HTMLElement {
    const card = document.createElement('div');
    card.className = 'ag-pending-card';
    card.dataset.reqId = req.id;
    card.innerHTML = `
      <div class="ag-inline-head">
        <span class="ag-alert-badge">⚡ ${escapeHtml(requestKindLabel(req.kind))} · ${escapeHtml(req.harnessName || 'Agente')}</span>
        <strong>${escapeHtml(req.title)}</strong>
      </div>
      ${req.conversationTitle ? `<div class="ag-pending-conv">Conversación: ${escapeHtml(req.conversationTitle)}</div>` : ''}
      ${req.detail ? `<pre class="ag-inline-cmd">${escapeHtml(req.detail)}</pre>` : ''}
      <div class="ag-inline-actions"></div>
    `;
    const actionsBox = card.querySelector<HTMLElement>('.ag-inline-actions');
    if (actionsBox) {
      for (const opt of req.options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'modal-btn ag-inline-btn ' +
          (opt.style === 'primary'
            ? 'primary'
            : opt.style === 'danger'
              ? 'danger-btn'
              : '');
        btn.textContent = opt.label;
        btn.title = opt.description || opt.label;
        btn.addEventListener('click', () => {
          actionsBox.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
            b.disabled = true;
          });
          btn.textContent = '✓ Enviado';
          void store.respondPendingPrompt(opt as AgentRequestOption, req.id, req.harnessId);
        });
        actionsBox.appendChild(btn);
      }
    }
    return card;
  }

  // ---------------------------------------------------------------------------
  // Configuración por harness
  // ---------------------------------------------------------------------------

  private openConfigModal(harnessId: string, store: AppStore): void {
    const h = store.getAgentsState().harnesses.find((x) => x.id === harnessId);
    if (!h) {
      store.showToast('Harness no encontrado', true);
      return;
    }
    this.configHarnessId = harnessId;
    this.configCleared.clear();
    this.renderConfigModal(h, store);
    this.root?.querySelector('#agConfigBackdrop')?.classList.add('open');
  }

  private closeConfigModal(): void {
    this.configHarnessId = null;
    this.configCleared.clear();
    const backdrop = this.root?.querySelector<HTMLElement>('#agConfigBackdrop');
    if (backdrop) {
      backdrop.onclick = null;
      backdrop.classList.remove('open');
      backdrop.innerHTML = '';
    }
  }

  private syncConfigModal(store: AppStore): void {
    // Si el harness configurado desaparece, cerramos el modal.
    if (!this.configHarnessId) return;
    const exists = store.getAgentsState().harnesses.some((h) => h.id === this.configHarnessId);
    if (!exists) this.closeConfigModal();
  }

  private renderConfigModal(h: AgentHarnessStatus, store: AppStore): void {
    const backdrop = this.root?.querySelector<HTMLElement>('#agConfigBackdrop');
    if (!backdrop) return;
    const fields = h.fields || [];

    const fieldHtml = fields
      .map((field) => this.renderConfigField(h, field))
      .join('');

    backdrop.innerHTML = `
      <div class="modal ag-config-modal">
        <div class="modal-head-row">
          <div class="ag-cfg-title">
            <span class="ag-cfg-icon">${harnessIcon(h.icon || h.id)}</span>
            <div>
              <h2>Configurar ${escapeHtml(h.name)}</h2>
              <p class="ag-cfg-sub">${escapeHtml(h.detail || h.subtitle || '')}</p>
            </div>
          </div>
          <button type="button" class="modal-btn" id="agCfgCloseBtn">Cerrar</button>
        </div>
        <p class="ag-cfg-note">La configuración y los secretos se guardan solo en tu PC. Los secretos nunca se envían a la tablet ni se muestran de vuelta.</p>
        <form id="agConfigForm" class="ag-config-form" autocomplete="off">
          <div class="ag-config-fields">
            ${
              fields.length > 0
                ? fieldHtml
                : '<div class="yt-results-empty">Este harness no tiene campos de configuración.</div>'
            }
          </div>
          <div class="ag-config-actions">
            <button type="button" class="modal-btn" id="agCfgReloadBtn">↻ Reconectar</button>
            <button type="submit" class="modal-btn primary" id="agCfgSaveBtn" ${fields.length === 0 ? 'disabled' : ''}>Guardar configuración</button>
          </div>
        </form>
      </div>
    `;

    backdrop.querySelector('#agCfgCloseBtn')?.addEventListener('click', () => this.closeConfigModal());
    backdrop.onclick = (e) => {
      if (e.target === backdrop) this.closeConfigModal();
    };

    backdrop.querySelector('#agCfgReloadBtn')?.addEventListener('click', async () => {
      const res = await store.triggerAction(
        'agents',
        'reload_harness',
        { harnessId: h.id },
        true
      );
      if (res.ok) {
        store.showToast(res.message || `${h.name} reconectado`);
      } else {
        store.showToast(res.error || 'No se pudo reconectar', true);
      }
    });

    // Botones para borrar secretos guardados (se envía __clear__ al guardar).
    backdrop.querySelectorAll<HTMLButtonElement>('[data-cfg-clear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.cfgClear || '';
        if (!key) return;
        const input = backdrop.querySelector<HTMLInputElement>(`[data-cfg-key="${key}"]`);
        const hadValue = btn.dataset.hadValue === '1';
        const isCleared = this.configCleared.has(key);
        if (isCleared) {
          this.configCleared.delete(key);
          if (input) {
            input.value = '';
            input.placeholder = hadValue ? '•••••••• (guardado)' : 'Sin guardar';
          }
          btn.textContent = hadValue ? 'Borrar guardado' : 'Sin guardado';
          btn.classList.remove('danger-btn');
        } else {
          if (!hadValue && !(input?.value.trim())) return;
          this.configCleared.add(key);
          if (input) {
            input.value = '';
            input.placeholder = 'Se borrará al guardar (pulsa de nuevo para cancelar)';
          }
          btn.textContent = 'Deshacer borrado';
          btn.classList.add('danger-btn');
        }
      });
    });

    const form = backdrop.querySelector<HTMLFormElement>('#agConfigForm');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = backdrop.querySelector<HTMLButtonElement>('#agCfgSaveBtn');
      const patch: Record<string, unknown> = {};
      let invalid = '';
      for (const field of fields) {
        const el = backdrop.querySelector<HTMLInputElement | HTMLSelectElement>(
          `[data-cfg-key="${field.key}"]`
        );
        if (!el) continue;
        if (field.type === 'boolean') {
          patch[field.key] = (el as HTMLInputElement).checked;
        } else if (field.type === 'number') {
          if (el.value.trim() === '') {
            invalid = `Completa ${field.label}`;
            break;
          }
          const n = Number(el.value);
          if (!Number.isFinite(n)) {
            invalid = `${field.label}: número inválido`;
            break;
          }
          patch[field.key] = n;
        } else if (field.type === 'password') {
          const value = el.value.trim();
          if (value) {
            patch[field.key] = value;
          } else if (this.configCleared.has(field.key)) {
            patch[field.key] = '__clear__';
          }
        } else {
          const value = String(el.value ?? '').trim();
          patch[field.key] = value;
        }
      }
      if (invalid) {
        store.showToast(invalid, true);
        return;
      }
      if (Object.keys(patch).length === 0) {
        store.showToast('No hay cambios para guardar');
        return;
      }
      if (saveBtn) saveBtn.disabled = true;
      try {
        const res = await store.triggerAction('agents', 'update_harness_config', {
          harnessId: h.id,
          patch,
        });
        if (res.ok) {
          this.closeConfigModal();
        }
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }

  private renderConfigField(h: AgentHarnessStatus, field: AgentHarnessConfigField): string {
    const value = h.config ? (h.config[field.key] as AgentHarnessConfigValue | undefined) : undefined;
    const desc = field.description
      ? `<small class="ag-cfg-desc">${escapeHtml(field.description)}</small>`
      : '';

    if (field.type === 'boolean') {
      const checked = value === true || value === 'true';
      return `
        <label class="ag-cfg-field ag-cfg-boolean">
          <span class="ag-cfg-check-row">
            <input type="checkbox" data-cfg-key="${escapeHtml(field.key)}" ${checked ? 'checked' : ''} />
            <span>
              <strong>${escapeHtml(field.label)}</strong>
              ${desc}
            </span>
          </span>
        </label>
      `;
    }

    if (field.type === 'select') {
      let options = field.options ? [...field.options] : [];
      if (field.key === 'model' && options.length === 0) {
        options = this.modelsFor(h).map((m) => ({ value: m.id, label: m.label }));
      }
      if (field.key === 'agent' && options.length === 0) {
        options = (h.agents || []).map((a) => ({ value: a, label: a }));
      }
      const current = typeof value === 'string' ? value : '';
      if (current && !options.some((o) => o.value === current)) {
        options.unshift({ value: current, label: `${current} (actual)` });
      }
      const allowDefault = h.id !== 'antigravity' && (field.key === 'model' || field.key === 'agent');
      const opts: string[] = [];
      if (allowDefault) opts.push(`<option value="">Predeterminado</option>`);
      for (const o of options) {
        opts.push(
          `<option value="${escapeHtml(o.value)}" ${o.value === current ? 'selected' : ''}>${escapeHtml(o.label)}</option>`
        );
      }
      if (options.length === 0 && !allowDefault) {
        opts.push(`<option value="${escapeHtml(current)}">${escapeHtml(current || 'Sin opciones')}</option>`);
      }
      return `
        <label class="ag-cfg-field">
          <strong>${escapeHtml(field.label)}</strong>
          <select data-cfg-key="${escapeHtml(field.key)}">${opts.join('')}</select>
          ${desc}
        </label>
      `;
    }

    if (field.type === 'number') {
      const numVal = typeof value === 'number' ? value : value !== undefined ? Number(value) : '';
      return `
        <label class="ag-cfg-field">
          <strong>${escapeHtml(field.label)}</strong>
          <input
            type="number"
            data-cfg-key="${escapeHtml(field.key)}"
            value="${Number.isFinite(Number(numVal)) ? escapeHtml(String(numVal)) : ''}"
            ${field.min !== undefined ? `min="${field.min}"` : ''}
            ${field.max !== undefined ? `max="${field.max}"` : ''}
            step="1"
            inputmode="numeric"
          />
          ${desc}
        </label>
      `;
    }

    if (field.type === 'password') {
      const hasValue = Boolean(field.hasValue ?? h.secretsSet?.[field.key]);
      return `
        <label class="ag-cfg-field">
          <span class="ag-cfg-label-row">
            <strong>${escapeHtml(field.label)}</strong>
            <span class="ag-secret-pill ${hasValue ? 'set' : ''}" data-secret-pill="${escapeHtml(field.key)}">${hasValue ? 'Guardado en este PC' : 'Sin guardar'}</span>
          </span>
          <span class="ag-cfg-secret-row">
            <input
              type="password"
              data-cfg-key="${escapeHtml(field.key)}"
              placeholder="${hasValue ? '•••••••• (guardado)' : 'Sin guardar'}"
              autocomplete="new-password"
            />
            <button
              type="button"
              class="modal-btn ag-cfg-clear-btn"
              data-cfg-clear="${escapeHtml(field.key)}"
              data-had-value="${hasValue ? '1' : '0'}"
              ${hasValue ? '' : 'disabled'}
            >${hasValue ? 'Borrar guardado' : 'Sin guardado'}</button>
          </span>
          ${desc}
        </label>
      `;
    }

    const textVal = value !== undefined && value !== null ? String(value) : '';
    return `
      <label class="ag-cfg-field">
        <strong>${escapeHtml(field.label)}</strong>
        <input
          type="text"
          data-cfg-key="${escapeHtml(field.key)}"
          value="${escapeHtml(textVal)}"
          placeholder="${escapeHtml(field.placeholder || '')}"
          autocomplete="off"
        />
        ${desc}
      </label>
    `;
  }
}
