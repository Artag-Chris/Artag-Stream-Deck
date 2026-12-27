import type { AgentHarnessStatus, AgentsState } from '@artag/contracts';
import type { AppStore } from '../../../../application/AppStore';
import { escapeHtml, harnessIcon } from './agentsUtils';

export interface MissionControlCallbacks {
  onOpenHarness: (harnessId: string) => void;
  onConfigureHarness: (harnessId: string) => void;
  onClose: () => void;
}

export class AgentsMissionControl {
  private openState = false;
  private lastSig = '';

  isOpen(): boolean {
    return this.openState;
  }

  open(backdrop: HTMLElement | null, store: AppStore, cb: MissionControlCallbacks): void {
    this.openState = true;
    this.lastSig = '';
    if (backdrop) {
      backdrop.classList.add('open');
      this.render(backdrop, store, cb);
    }
  }

  close(backdrop: HTMLElement | null): void {
    this.openState = false;
    this.lastSig = '';
    backdrop?.classList.remove('open');
  }

  update(backdrop: HTMLElement | null, store: AppStore, cb: MissionControlCallbacks): void {
    if (!this.openState || !backdrop) return;
    this.render(backdrop, store, cb);
  }

  private render(backdrop: HTMLElement, store: AppStore, cb: MissionControlCallbacks): void {
    const state = store.getState();
    const ag: AgentsState = store.getAgentsState();
    const outbox = state.promptOutbox;
    const sig = JSON.stringify([
      ag.harnesses.map((h) => [h.id, h.connected, h.enabled, h.runningCount, h.conversationCount, h.selectedModel, h.detail]),
      ag.pendingRequests.map((p) => [p.id, p.harnessId, p.title]),
      outbox.map((q) => [q.clientMsgId, q.harnessId, q.prompt]),
    ]);
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const totalConnected = ag.harnesses.filter((h) => h.connected).length;
    const totalRunning = ag.harnesses.reduce((sum, h) => sum + (h.runningCount || 0), 0);
    const totalPending = ag.pendingRequests.length;
    const totalQueued = outbox.length;

    const harnessCards = ag.harnesses
      .map((h: AgentHarnessStatus) => {
        const hPending = ag.pendingRequests.filter((p) => p.harnessId === h.id).length;
        const hQueued = outbox.filter((q) => (q.harnessId || 'antigravity') === h.id).length;
        const statusCls = h.connected ? 'running' : 'idle';
        const statusLabel = !h.enabled ? 'Desactivado' : h.connected ? 'Conectado' : 'Offline';
        return `
          <div class="ag-mc-card">
            <div class="ag-mc-card-head">
              <span class="ag-mc-icon">${harnessIcon(h.id)}</span>
              <div class="ag-mc-meta">
                <strong>${escapeHtml(h.name)}</strong>
                <span>${escapeHtml(h.subtitle || h.detail || statusLabel)}</span>
              </div>
              <span class="np-status ${statusCls}">${statusLabel}</span>
            </div>
            <div class="ag-mc-stats">
              <span class="ag-stat">${h.runningCount || 0} corriendo</span>
              <span class="ag-stat">${h.conversationCount || 0} hilos</span>
              ${hPending ? `<span class="ag-stat ag-stat-warn">${hPending} pendiente${hPending > 1 ? 's' : ''}</span>` : ''}
              ${hQueued ? `<span class="ag-stat">${hQueued} en cola</span>` : ''}
              ${h.selectedModel ? `<span class="ag-stat">${escapeHtml(h.selectedModel)}</span>` : ''}
            </div>
            <div class="ag-mc-actions">
              <button type="button" class="modal-btn primary" data-mc-open="${escapeHtml(h.id)}">Abrir</button>
              <button type="button" class="modal-btn" data-mc-config="${escapeHtml(h.id)}">Configurar</button>
              <button type="button" class="modal-btn danger-btn" data-mc-close="${escapeHtml(h.id)}" data-mc-name="${escapeHtml(h.name)}">Cerrar</button>
            </div>
          </div>
        `;
      })
      .join('');

    const pendingHtml = totalPending
      ? ag.pendingRequests
          .map(
            (p) => `
          <div class="ag-mc-row">
            <div>
              <strong>${escapeHtml(p.harnessName || p.harnessId)}</strong>
              <span class="ag-mc-row-sub">${escapeHtml(p.title)}</span>
            </div>
            <button type="button" class="modal-btn primary" data-mc-open="${escapeHtml(p.harnessId)}">Responder</button>
          </div>
        `
          )
          .join('')
      : `<div class="ag-mc-empty">Ningún agente está esperando aprobación.</div>`;

    const outboxHtml = totalQueued
      ? outbox
          .map(
            (q) => `
          <div class="ag-mc-row">
            <div style="min-width:0;flex:1;">
              <strong>${escapeHtml(q.harnessId || 'antigravity')}</strong>
              <span class="ag-mc-row-sub">${escapeHtml(q.prompt.slice(0, 90))}${q.prompt.length > 90 ? '…' : ''}</span>
            </div>
            <button type="button" class="modal-btn danger-btn" data-mc-del-q="${escapeHtml(q.clientMsgId)}">Cancelar</button>
          </div>
        `
          )
          .join('')
      : `<div class="ag-mc-empty">Cola vacía — todos los prompts fueron entregados.</div>`;

    backdrop.innerHTML = `
      <div class="modal ag-mc-modal">
        <div class="modal-head-row">
          <div>
            <h2>Mission Control</h2>
            <p class="ag-harness-lead">Vista unificada y extensible: cualquier harness nuevo (Claude Code, Codex, etc.) aparece aquí solo.</p>
          </div>
          <div style="display:flex;gap:0.4rem;">
            <button type="button" class="modal-btn" id="agMcRefreshBtn">↻</button>
            <button type="button" class="modal-btn" id="agMcCloseBtn">Cerrar</button>
          </div>
        </div>

        <div class="ag-mc-kpis">
          <div class="ag-mc-kpi"><strong>${totalConnected}/${ag.harnesses.length}</strong><span>Conectados</span></div>
          <div class="ag-mc-kpi"><strong>${totalRunning}</strong><span>Ejecutando</span></div>
          <div class="ag-mc-kpi"><strong>${totalPending}</strong><span>Pendientes</span></div>
          <div class="ag-mc-kpi"><strong>${totalQueued}</strong><span>En cola</span></div>
        </div>

        <h3 class="ag-mc-sec">Harnesses activos</h3>
        <div class="ag-mc-grid">
          ${harnessCards || `<div class="ag-mc-empty">Sin harnesses registrados todavía.</div>`}
        </div>

        <h3 class="ag-mc-sec">Solicitudes pendientes</h3>
        <div class="ag-mc-list">${pendingHtml}</div>

        <div class="ag-mc-sec-row">
          <h3 class="ag-mc-sec" style="margin:0;">Cola de prompts</h3>
          ${
            totalQueued
              ? `<div style="display:flex;gap:0.4rem;">
                  <button type="button" class="modal-btn" id="agMcRetryQBtn">Reintentar</button>
                  <button type="button" class="modal-btn danger-btn" id="agMcClearQBtn">Vaciar</button>
                </div>`
              : ''
          }
        </div>
        <div class="ag-mc-list">${outboxHtml}</div>
      </div>
    `;

    backdrop.querySelector('#agMcCloseBtn')?.addEventListener('click', () => {
      this.close(backdrop);
      cb.onClose();
    });
    backdrop.querySelector('#agMcRefreshBtn')?.addEventListener('click', () => {
      void store.triggerAction('agents', 'refresh');
    });
    backdrop.querySelector('#agMcRetryQBtn')?.addEventListener('click', () => {
      store.retryOutboxPrompts();
    });
    backdrop.querySelector('#agMcClearQBtn')?.addEventListener('click', () => {
      for (const q of [...store.getState().promptOutbox]) {
        store.removeOutboxPrompt(q.clientMsgId);
      }
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-mc-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.mcOpen || '';
        this.close(backdrop);
        cb.onOpenHarness(id);
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-mc-config]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.mcConfig || '';
        this.close(backdrop);
        cb.onConfigureHarness(id);
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-mc-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.mcClose || '';
        const name = btn.dataset.mcName || id;
        if (id && confirm(`¿Cerrar ${name} en el PC?`)) {
          void store.triggerAction('agents', 'close_harness', { harnessId: id });
        }
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-mc-del-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.mcDelQ || '';
        if (id) store.removeOutboxPrompt(id);
      });
    });
  }
}
