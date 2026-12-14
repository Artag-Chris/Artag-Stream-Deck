import type { AntigravityConversation } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';

type AgTab = 'all' | 'running' | 'pinned';

const QUICK_PROMPTS = [
  {
    label: 'Correr tests',
    title: 'Revisión de tests',
    prompt: 'Ejecuta toda la suite de tests del proyecto actual y dime si hay algún fallo.',
  },
  {
    label: 'Git status',
    title: 'Estado Git',
    prompt: 'Revisa git status y git diff del workspace actual y hazme un resumen breve de los cambios pendientes.',
  },
  {
    label: 'Revisar errores',
    title: 'Diagnóstico de errores',
    prompt: 'Busca errores de TypeScript o build en el proyecto actual y propón cómo corregirlos.',
  },
  {
    label: 'Resumen proyecto',
    title: 'Resumen rápido',
    prompt: 'Hazme un resumen corto del estado actual del proyecto y qué tareas faltan por terminar.',
  },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRelativeTime(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'ahora';
  if (diffMin < 60) return `hace ${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `hace ${h}h`;
  return `hace ${Math.floor(h / 24)}d`;
}

export class AntigravityViewController {
  private root: HTMLElement | null = null;
  private activeTab: AgTab = 'all';
  private filterQuery = '';
  private lastListSig = '';
  private sending = false;

  mount(container: HTMLElement, store: AppStore): void {
    this.activeTab = 'all';
    this.filterQuery = '';
    this.lastListSig = '';

    container.innerHTML = `
      <div class="steam-view">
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

        <div class="ag-body">
          <!-- Izquierda: Lista de conversaciones -->
          <section class="steam-left">
            <div class="steam-library-panel">
              <div class="steam-tabs-row">
                <button class="st-tab active" data-ag-tab="all" id="agTabAll">Todas (0)</button>
                <button class="st-tab" data-ag-tab="running" id="agTabRunning">Ejecutando (0)</button>
                <button class="st-tab" data-ag-tab="pinned" id="agTabPinned">Fijadas / ★</button>
              </div>
              <div class="steam-filter-bar">
                <input
                  type="text"
                  id="agFilterInput"
                  placeholder="Buscar conversación..."
                  autocomplete="off"
                />
                <span class="steam-count" id="agConvCount">0</span>
              </div>
              <div class="ag-conv-list" id="agConvList"></div>
            </div>
          </section>

          <!-- Derecha: Enviar nuevo prompt + Presets -->
          <section class="ag-right">
            <form class="ag-composer" id="agPromptForm">
              <div class="ag-comp-head">
                <h3>Nuevo Prompt para tu PC</h3>
                <select id="agModelSelect">
                  <option value="flash">Flash (Rápido)</option>
                  <option value="pro">Pro (Complejo)</option>
                  <option value="flash_lite">Flash Lite</option>
                </select>
              </div>
              <input
                type="text"
                id="agTitleInput"
                placeholder="Título opcional (ej: Arreglar login)"
                autocomplete="off"
              />
              <textarea
                id="agPromptInput"
                placeholder="Escribe la instrucción que quieres que Antigravity ejecute en tu PC..."
                required
              ></textarea>
              <button type="submit" class="ag-send-btn" id="agSendBtn">
                <span class="btn-svg">${ICONS.send}</span>
                <span>Enviar y Ejecutar en PC</span>
              </button>
            </form>

            <div class="ag-presets-card">
              <div class="ag-presets-title">Prompts Rápidos (1 toque)</div>
              <div class="ag-presets-grid" id="agPresetsGrid"></div>
            </div>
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

    const promptForm = container.querySelector<HTMLFormElement>('#agPromptForm');
    const titleInput = container.querySelector<HTMLInputElement>('#agTitleInput');
    const promptInput = container.querySelector<HTMLTextAreaElement>('#agPromptInput');
    const modelSelect = container.querySelector<HTMLSelectElement>('#agModelSelect');

    promptForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const prompt = promptInput?.value.trim() || '';
      if (!prompt || this.sending) return;
      this.sending = true;
      const res = await store.triggerAction('antigravity', 'create_prompt', {
        title: titleInput?.value.trim() || undefined,
        prompt,
        model: modelSelect?.value || 'flash',
      });
      this.sending = false;
      if (res.ok && promptInput && titleInput) {
        promptInput.value = '';
        titleInput.value = '';
      }
    });

    const presetsGrid = container.querySelector<HTMLElement>('#agPresetsGrid');
    if (presetsGrid) {
      for (const preset of QUICK_PROMPTS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-preset-btn';
        btn.textContent = preset.label;
        btn.addEventListener('click', () => {
          store.triggerAction('antigravity', 'create_prompt', {
            title: preset.title,
            prompt: preset.prompt,
            model: modelSelect?.value || 'flash',
          });
        });
        presetsGrid.appendChild(btn);
      }
    }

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
    const convCount = this.root.querySelector<HTMLElement>('#agConvCount');
    const listEl = this.root.querySelector<HTMLElement>('#agConvList');

    if (soundLabel) {
      soundLabel.textContent = s.soundAlertsEnabled ? 'Alertas ON' : 'Alertas OFF';
    }

    if (statusPill) {
      if (!ag.apiAvailable) {
        statusPill.textContent = 'API local no conectada';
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
      tabRunning.textContent = `Ejecutando (${ag.runningCount})`;
      tabRunning.classList.toggle('active', this.activeTab === 'running');
    }
    if (tabPinned) {
      tabPinned.classList.toggle('active', this.activeTab === 'pinned');
    }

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

    if (convCount) {
      convCount.textContent = `${list.length}`;
    }

    if (!listEl) return;

    const sig = `${this.activeTab}|${list
      .map((c) => `${c.id}:${c.runState}:${c.pinned ? 1 : 0}:${c.starred ? 1 : 0}`)
      .join('|')}`;
    if (sig === this.lastListSig) return;
    this.lastListSig = sig;

    if (!ag.apiAvailable) {
      listEl.innerHTML = `<div class="yt-results-empty">Inicia el servidor PC desde Antigravity (o con ANTIGRAVITY_LS_ADDRESS) para ver y crear conversaciones en vivo.</div>`;
      return;
    }

    if (list.length === 0) {
      listEl.innerHTML = `<div class="yt-results-empty">No hay conversaciones en esta vista</div>`;
      return;
    }

    listEl.innerHTML = '';
    for (const conv of list) {
      const isRunning = conv.runState === 'RUN_STATE_RUNNING';
      const item = document.createElement('div');
      item.className = 'ag-conv-item' + (isRunning ? ' running' : '');
      item.innerHTML = `
        <div class="ag-conv-main">
          <div class="ag-conv-top">
            <span class="ag-state-dot ${isRunning ? 'running' : 'idle'}"></span>
            <strong class="ag-conv-title">${escapeHtml(conv.title)}</strong>
            <span class="ag-conv-time">${escapeHtml(formatRelativeTime(conv.updateTime))}</span>
          </div>
          ${conv.summary && conv.summary !== conv.title ? `<div class="ag-conv-sum">${escapeHtml(conv.summary)}</div>` : ''}
        </div>
        <div class="ag-conv-actions">
          <button type="button" class="ag-mini-btn ${conv.pinned ? 'on' : ''}" data-pin="${escapeHtml(conv.id)}" title="Fijar">📌</button>
          <button type="button" class="ag-mini-btn ${conv.starred ? 'on' : ''}" data-star="${escapeHtml(conv.id)}" title="Destacar">★</button>
        </div>
      `;

      item.querySelector<HTMLButtonElement>('[data-pin]')?.addEventListener('click', () => {
        store.triggerAction('antigravity', 'toggle_pin', { id: conv.id });
      });
      item.querySelector<HTMLButtonElement>('[data-star]')?.addEventListener('click', () => {
        store.triggerAction('antigravity', 'toggle_star', { id: conv.id });
      });

      listEl.appendChild(item);
    }
  }
}
