import type { AntigravityConversation, AntigravityMessage } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';

type AgTab = 'all' | 'running' | 'pinned';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMessageHtml(text: string): string {
  // Lightweight readable formatting for assistant/user chat bubbles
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

export class AntigravityViewController {
  private root: HTMLElement | null = null;
  private activeTab: AgTab = 'all';
  private filterQuery = '';
  private lastListSig = '';
  private lastChatSig = '';
  private sending = false;

  mount(container: HTMLElement, store: AppStore): void {
    this.activeTab = 'all';
    this.filterQuery = '';
    this.lastListSig = '';
    this.lastChatSig = '';

    container.innerHTML = `
      <div class="ag-view">
        <div class="yt-subbar">
          <button class="back-btn" id="agBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>
          <div class="yt-brand">
            <span class="ag-logo">${ICONS.antigravity}</span>
            <span>Antigravity</span>
            <span class="np-status" id="agStatusPill">Verificando...</span>
          </div>
          <div class="yt-subbar-actions">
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

        <div class="ag-chat-layout">
          <!-- Sidebar Izquierdo: Conversaciones -->
          <aside class="ag-sidebar">
            <div class="ag-filter-tabs">
              <button class="ag-ftab active" data-ag-tab="all" id="agTabAll">Todas (0)</button>
              <button class="ag-ftab" data-ag-tab="running" id="agTabRunning">Activas (0)</button>
              <button class="ag-ftab" data-ag-tab="pinned" id="agTabPinned">★</button>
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

          <!-- Panel Derecho: Chat en vivo + Envío directo -->
          <section class="ag-chat-panel">
            <div class="ag-chat-header">
              <div class="ag-chat-header-info">
                <span class="ag-state-dot" id="agChatDot"></span>
                <strong id="agChatTitle">Selecciona una conversación</strong>
              </div>
              <div class="ag-chat-header-actions">
                <select id="agModelSelect" class="ag-model-select" title="Modelo para nuevo hilo">
                  <option value="flash">Flash</option>
                  <option value="pro">Pro</option>
                  <option value="flash_lite">Lite</option>
                </select>
                <button type="button" class="ag-mini-btn" id="agPinSelected" title="Fijar">📌</button>
                <button type="button" class="ag-mini-btn" id="agStarSelected" title="Destacar">★</button>
              </div>
            </div>

            <div class="ag-messages-scroll" id="agMessagesScroll"></div>

            <div class="ag-inline-pending" id="agInlinePending" style="display:none;"></div>

            <form class="ag-reply-bar" id="agReplyForm">
              <textarea
                id="agPromptInput"
                rows="2"
                placeholder="Escribe tu prompt para continuar esta conversación en tu PC..."
                required
              ></textarea>
              <div class="ag-reply-buttons">
                <button type="submit" class="ag-send-btn" id="agSendActiveBtn" title="Envía el prompt directo al chat abierto en Antigravity">
                  <span class="btn-svg">${ICONS.send}</span>
                  <span>Enviar al Chat</span>
                </button>
                <button type="button" class="ag-new-thread-btn" id="agNewThreadBtn" title="Crear una conversación nueva con este prompt">
                  + Nuevo Hilo
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    `;

    this.root = container;

    container.querySelector('#agBackBtn')?.addEventListener('click', () => store.goHome());
    container.querySelector('#agFocusBtn')?.addEventListener('click', () => {
      store.triggerAction('antigravity', 'focus');
    });
    container.querySelector('#agRefreshBtn')?.addEventListener('click', () => {
      store.triggerAction('antigravity', 'refresh');
    });
    container.querySelector('#agSoundBtn')?.addEventListener('click', () => {
      store.toggleSoundAlerts();
    });

    container.querySelector('#agPinSelected')?.addEventListener('click', () => {
      const id = store.getAntigravityState().selectedConversationId;
      if (id) store.triggerAction('antigravity', 'toggle_pin', { id });
    });
    container.querySelector('#agStarSelected')?.addEventListener('click', () => {
      const id = store.getAntigravityState().selectedConversationId;
      if (id) store.triggerAction('antigravity', 'toggle_star', { id });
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
    const modelSelect = container.querySelector<HTMLSelectElement>('#agModelSelect');
    const newThreadBtn = container.querySelector<HTMLButtonElement>('#agNewThreadBtn');

    // Primary action: enqueue FIFO with guaranteed ACK & auto-retry over Tailscale/mobile
    replyForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const prompt = promptInput?.value.trim() || '';
      if (!prompt) return;
      store.enqueueAntigravityPrompt(prompt);
      if (promptInput) {
        promptInput.value = '';
      }
    });

    // Secondary action: create a brand-new conversation via API
    newThreadBtn?.addEventListener('click', async () => {
      const prompt = promptInput?.value.trim() || '';
      if (!prompt || this.sending) {
        store.showToast('Escribe primero el prompt arriba', true);
        return;
      }
      this.sending = true;
      const res = await store.triggerAction('antigravity', 'create_prompt', {
        prompt,
        model: modelSelect?.value || 'flash',
      });
      this.sending = false;
      if (res.ok && promptInput) {
        promptInput.value = '';
      }
    });

    this.update(store);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const s = store.getState();
    const ag = store.getAntigravityState();

    const statusPill = this.root.querySelector<HTMLElement>('#agStatusPill');
    const soundLabel = this.root.querySelector<HTMLElement>('#agSoundLabel');
    const tabAll = this.root.querySelector<HTMLElement>('#agTabAll');
    const tabRunning = this.root.querySelector<HTMLElement>('#agTabRunning');
    const tabPinned = this.root.querySelector<HTMLElement>('#agTabPinned');
    const listEl = this.root.querySelector<HTMLElement>('#agConvList');

    const chatDot = this.root.querySelector<HTMLElement>('#agChatDot');
    const chatTitle = this.root.querySelector<HTMLElement>('#agChatTitle');
    const pinBtn = this.root.querySelector<HTMLElement>('#agPinSelected');
    const starBtn = this.root.querySelector<HTMLElement>('#agStarSelected');
    const messagesEl = this.root.querySelector<HTMLElement>('#agMessagesScroll');

    if (soundLabel) {
      soundLabel.textContent = s.soundAlertsEnabled ? 'Alertas ON' : 'Alertas OFF';
    }

    const inlinePendingEl = this.root.querySelector<HTMLElement>('#agInlinePending');
    if (inlinePendingEl) {
      const pending = ag.pendingPrompt;
      if (pending && !store.isPromptHandled(pending.id)) {
        if (inlinePendingEl.dataset.promptId !== pending.id) {
          inlinePendingEl.dataset.promptId = pending.id;
          inlinePendingEl.innerHTML = `
            <div class="ag-inline-head">
              <span class="ag-alert-badge">⚡ Comando pendiente</span>
              <strong>${escapeHtml(pending.title)}</strong>
            </div>
            ${pending.detail ? `<pre class="ag-inline-cmd">${escapeHtml(pending.detail)}</pre>` : ''}
            <div class="ag-inline-actions" id="agInlineActions"></div>
          `;
          const actionsBox = inlinePendingEl.querySelector('#agInlineActions');
          if (actionsBox) {
            for (const opt of pending.options) {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className =
                'modal-btn ag-inline-btn ' +
                (opt.style === 'primary' ? 'primary' : opt.style === 'danger' ? 'danger-btn' : '');
              btn.textContent = opt.label;
              btn.addEventListener('click', () => {
                // Deshabilitar todos los botones inmediatamente (1 solo uso por comando)
                actionsBox.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
                  b.disabled = true;
                });
                btn.textContent = '✓ Enviado';
                void store.respondPendingPrompt(opt, pending.id);
              });
              actionsBox.appendChild(btn);
            }
          }
        }
        inlinePendingEl.style.display = 'flex';
      } else {
        inlinePendingEl.style.display = 'none';
        delete inlinePendingEl.dataset.promptId;
      }
    }

    if (statusPill) {
      if (s.promptOutbox.length > 0) {
        statusPill.textContent = `⏳ ${s.promptOutbox.length} en cola`;
        statusPill.className = 'np-status warn';
      } else if (!ag.apiAvailable) {
        statusPill.textContent = 'API local offline';
        statusPill.className = 'np-status warn';
      } else if (ag.runningCount > 0) {
        statusPill.textContent = `${ag.runningCount} ejecutando...`;
        statusPill.className = 'np-status live';
      } else {
        statusPill.textContent = 'Listo';
        statusPill.className = 'np-status paused';
      }
    }

    if (tabAll) {
      tabAll.textContent = `Todas (${ag.conversations.length})`;
      tabAll.classList.toggle('active', this.activeTab === 'all');
    }
    if (tabRunning) {
      tabRunning.textContent = `Activas (${ag.runningCount})`;
      tabRunning.classList.toggle('active', this.activeTab === 'running');
    }
    if (tabPinned) {
      tabPinned.classList.toggle('active', this.activeTab === 'pinned');
    }

    // Filter conversations
    let list: AntigravityConversation[] = ag.conversations;
    if (this.activeTab === 'running') {
      list = list.filter((c) => c.runState === 'RUN_STATE_RUNNING');
    } else if (this.activeTab === 'pinned') {
      list = list.filter((c) => c.pinned || c.starred);
    }

    if (this.filterQuery) {
      list = list.filter(
        (c) =>
          c.title.toLowerCase().includes(this.filterQuery) ||
          c.summary.toLowerCase().includes(this.filterQuery)
      );
    }

    if (listEl) {
      const sig = `${this.activeTab}|${ag.selectedConversationId}|${list
        .map((c) => `${c.id}:${c.runState}:${c.pinned ? 1 : 0}:${c.starred ? 1 : 0}`)
        .join('|')}`;

      if (sig !== this.lastListSig) {
        this.lastListSig = sig;
        if (!ag.apiAvailable) {
          listEl.innerHTML = `<div class="yt-results-empty">API local de Antigravity no detectada.</div>`;
        } else if (list.length === 0) {
          listEl.innerHTML = `<div class="yt-results-empty">Sin conversaciones</div>`;
        } else {
          listEl.innerHTML = '';
          for (const conv of list) {
            const isRunning = conv.runState === 'RUN_STATE_RUNNING';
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
              </div>
            `;
            item.addEventListener('click', () => {
              store.triggerAction('antigravity', 'select_conversation', { id: conv.id }, true);
            });
            listEl.appendChild(item);
          }
        }
      }
    }

    // Selected conversation chat pane
    const selectedConv = ag.conversations.find((c) => c.id === ag.selectedConversationId) || null;
    if (chatTitle && chatDot) {
      if (selectedConv) {
        const running = selectedConv.runState === 'RUN_STATE_RUNNING';
        chatTitle.textContent = selectedConv.title;
        chatDot.className = `ag-state-dot ${running ? 'running' : 'idle'}`;
      } else {
        chatTitle.textContent = 'Selecciona una conversación';
        chatDot.className = 'ag-state-dot idle';
      }
    }
    pinBtn?.classList.toggle('on', Boolean(selectedConv?.pinned));
    starBtn?.classList.toggle('on', Boolean(selectedConv?.starred));

    if (messagesEl) {
      const msgs: AntigravityMessage[] = ag.selectedMessages || [];
      const chatSig = `${ag.selectedConversationId}|${msgs.length}|${msgs[msgs.length - 1]?.id || ''}|${msgs[msgs.length - 1]?.text.length || 0}`;
      if (chatSig !== this.lastChatSig) {
        this.lastChatSig = chatSig;
        if (msgs.length === 0) {
          messagesEl.innerHTML = `<div class="yt-results-empty">Sin mensajes recientes en esta conversación. Escribe abajo para enviar un prompt.</div>`;
        } else {
          messagesEl.innerHTML = '';
          for (const m of msgs) {
            const bubble = document.createElement('div');
            bubble.className = `ag-bubble ${m.role}`;
            bubble.innerHTML = `
              <div class="ag-bubble-head">${m.role === 'user' ? 'Tú' : 'Antigravity'}</div>
              <div class="ag-bubble-body">${formatMessageHtml(m.text)}</div>
            `;
            messagesEl.appendChild(bubble);
          }
          // Auto-scroll to latest message
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }
      }
    }
  }
}
