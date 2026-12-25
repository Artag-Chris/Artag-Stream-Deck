import type {
  AgentHarnessStatus,
  AgentMessage,
  AgentPendingRequest,
  AgentRequestOption,
} from '@artag/contracts';
import type { AppStore } from '../../../../application/AppStore';
import { escapeHtml, formatMessageHtml, requestKindLabel } from './agentsUtils';

export function buildAgentPendingCard(req: AgentPendingRequest, store: AppStore): HTMLElement {
  const card = document.createElement('div');
  card.className = 'ag-pending-card';
  card.dataset.reqId = req.id;
  card.innerHTML = `
    <div class="ag-inline-head">
      <span class="ag-alert-badge">${escapeHtml(requestKindLabel(req.kind))} · ${escapeHtml(req.harnessName || 'Agente')}</span>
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
        (opt.style === 'primary' ? 'primary' : opt.style === 'danger' ? 'danger-btn' : '');
      btn.textContent = opt.label;
      btn.title = opt.description || opt.label;
      btn.addEventListener('click', () => {
        actionsBox.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
          b.disabled = true;
        });
        btn.textContent = 'Enviado';
        void store.respondPendingPrompt(opt as AgentRequestOption, req.id, req.harnessId);
      });
      actionsBox.appendChild(btn);
    }
  }
  return card;
}

export function renderAgentMessages(
  messagesEl: HTMLElement,
  msgs: AgentMessage[],
  harness: AgentHarnessStatus | null,
  hasSelectedConv: boolean
): void {
  if (!harness) {
    messagesEl.innerHTML = `<div class="yt-results-empty">No hay harness disponibles.</div>`;
    return;
  }
  if (msgs.length === 0) {
    let empty =
      'Selecciona una conversación de la izquierda o escribe un prompt abajo para enviar o crear un hilo nuevo.';
    if (!harness.enabled) empty = `${escapeHtml(harness.name)} está desactivado en configuración.`;
    else if (!harness.connected) {
      empty = `${escapeHtml(harness.name)} no está conectado ahora mismo.<br/>${escapeHtml(harness.detail || '')}`;
    } else if (hasSelectedConv) {
      empty = 'Sin mensajes recientes en esta conversación. Escribe abajo para continuar.';
    }
    messagesEl.innerHTML = `<div class="yt-results-empty">${empty}</div>`;
    return;
  }

  messagesEl.innerHTML = '';
  for (const m of msgs) {
    const bubble = document.createElement('div');
    bubble.className = `ag-bubble ${m.role}`;
    bubble.innerHTML = `
      <div class="ag-bubble-head">${escapeHtml(m.role === 'user' ? 'Tú' : harness.name)}</div>
      <div class="ag-bubble-body">${formatMessageHtml(m.text)}</div>
    `;
    messagesEl.appendChild(bubble);
  }
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
