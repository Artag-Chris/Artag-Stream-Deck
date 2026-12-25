import type { AgentsState } from '@artag/contracts';
import type { AppStore } from '../../../../application/AppStore';
import { escapeHtml, getModelLabel, harnessIcon, harnessStatus } from './agentsUtils';

export function renderAgentsSelectorModal(params: {
  root: HTMLElement | null;
  open: boolean;
  ag: AgentsState;
  lastSig: string;
  store: AppStore;
  onSelectHarness: (harnessId: string) => void;
  onOpenConfig: (harnessId: string) => void;
}): string {
  const { root, open, ag, lastSig, store, onSelectHarness, onOpenConfig } = params;
  if (!root) return lastSig;
  const backdrop = root.querySelector<HTMLElement>('#agSelector');
  if (!backdrop) return lastSig;
  backdrop.classList.toggle('open', open);
  if (!open) return lastSig;

  const listEl = root.querySelector<HTMLElement>('#agHarnessList');
  if (!listEl) return lastSig;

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
  if (sig === lastSig) return lastSig;

  if (ag.harnesses.length === 0) {
    listEl.innerHTML = `<div class="yt-results-empty">No hay harness configurados. Revisa la configuración del servidor.</div>`;
    return sig;
  }

  listEl.innerHTML = '';
  for (const h of ag.harnesses) {
    const st = harnessStatus(h);
    const isActive = h.id === ag.activeHarnessId;
    const notifCount = ag.notifications.filter((n) => n.harnessId === h.id).length;
    const pendingCount = ag.pendingRequests.filter((r) => r.harnessId === h.id).length;
    const modelLabel = getModelLabel(h, h.selectedModel);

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
        <span class="ag-stat">${h.runningCount} activa${h.runningCount === 1 ? '' : 's'}</span>
        <span class="ag-stat">${h.conversationCount} chat${h.conversationCount === 1 ? '' : 's'}</span>
        ${modelLabel ? `<span class="ag-stat">${escapeHtml(modelLabel)}</span>` : ''}
        ${h.selectedAgent ? `<span class="ag-stat">${escapeHtml(h.selectedAgent)}</span>` : ''}
        ${notifCount > 0 ? `<span class="ag-stat warn">${notifCount} alerta${notifCount === 1 ? '' : 's'}</span>` : ''}
        ${pendingCount > 0 ? `<span class="ag-stat warn">${pendingCount} pendiente${pendingCount === 1 ? '' : 's'}</span>` : ''}
      </div>
      <div class="ag-harness-actions">
        <button type="button" class="modal-btn primary" data-ag-open="${escapeHtml(h.id)}">Abrir</button>
        <button type="button" class="modal-btn" data-ag-config="${escapeHtml(h.id)}">Configurar</button>
      </div>
    `;
    card.querySelector<HTMLButtonElement>('[data-ag-open]')?.addEventListener('click', () => {
      void store.triggerAction('agents', 'select_harness', { harnessId: h.id });
      onSelectHarness(h.id);
    });
    card.querySelector<HTMLButtonElement>('[data-ag-config]')?.addEventListener('click', () => {
      onOpenConfig(h.id);
    });
    listEl.appendChild(card);
  }
  return sig;
}
