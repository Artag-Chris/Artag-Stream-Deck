import type {
  AgentHarnessConfigField,
  AgentHarnessConfigValue,
  AgentHarnessStatus,
} from '@artag/contracts';
import type { AppStore } from '../../../../application/AppStore';
import { escapeHtml, harnessIcon, modelsForHarness } from './agentsUtils';

export class AgentsConfigModal {
  private harnessId: string | null = null;
  private readonly cleared = new Set<string>();

  reset(): void {
    this.harnessId = null;
    this.cleared.clear();
  }

  open(root: HTMLElement | null, harnessId: string, store: AppStore): void {
    const h = store.getAgentsState().harnesses.find((x) => x.id === harnessId);
    if (!h) {
      store.showToast('Harness no encontrado', true);
      return;
    }
    this.harnessId = harnessId;
    this.cleared.clear();
    this.render(root, h, store);
    root?.querySelector('#agConfigBackdrop')?.classList.add('open');
  }

  close(root: HTMLElement | null): void {
    this.harnessId = null;
    this.cleared.clear();
    const backdrop = root?.querySelector<HTMLElement>('#agConfigBackdrop');
    if (backdrop) {
      backdrop.onclick = null;
      backdrop.classList.remove('open');
      backdrop.innerHTML = '';
    }
  }

  sync(root: HTMLElement | null, store: AppStore): void {
    if (!this.harnessId) return;
    const exists = store.getAgentsState().harnesses.some((h) => h.id === this.harnessId);
    if (!exists) this.close(root);
  }

  private render(root: HTMLElement | null, h: AgentHarnessStatus, store: AppStore): void {
    const backdrop = root?.querySelector<HTMLElement>('#agConfigBackdrop');
    if (!backdrop) return;
    const fields = h.fields || [];
    const fieldHtml = fields.map((field) => this.renderField(h, field)).join('');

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

    backdrop.querySelector('#agCfgCloseBtn')?.addEventListener('click', () => this.close(root));
    backdrop.onclick = (e) => {
      if (e.target === backdrop) this.close(root);
    };

    backdrop.querySelector('#agCfgReloadBtn')?.addEventListener('click', async () => {
      const res = await store.triggerAction('agents', 'reload_harness', { harnessId: h.id }, true);
      if (res.ok) store.showToast(res.message || `${h.name} reconectado`);
      else store.showToast(res.error || 'No se pudo reconectar', true);
    });

    backdrop.querySelectorAll<HTMLButtonElement>('[data-cfg-clear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.cfgClear || '';
        if (!key) return;
        const input = backdrop.querySelector<HTMLInputElement>(`[data-cfg-key="${key}"]`);
        const hadValue = btn.dataset.hadValue === '1';
        if (this.cleared.has(key)) {
          this.cleared.delete(key);
          if (input) {
            input.value = '';
            input.placeholder = hadValue ? '•••••••• (guardado)' : 'Sin guardar';
          }
          btn.textContent = hadValue ? 'Borrar guardado' : 'Sin guardado';
          btn.classList.remove('danger-btn');
        } else {
          if (!hadValue && !input?.value.trim()) return;
          this.cleared.add(key);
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
          if (value) patch[field.key] = value;
          else if (this.cleared.has(field.key)) patch[field.key] = '__clear__';
        } else {
          patch[field.key] = String(el.value ?? '').trim();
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
        if (res.ok) this.close(root);
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }

  private renderField(h: AgentHarnessStatus, field: AgentHarnessConfigField): string {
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
        options = modelsForHarness(h).map((m) => ({ value: m.id, label: m.label }));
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
