import type { MacroItem, MacroKind } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { getModuleIcon, ICONS } from '../../icons';
import '../../styles/macros.css';

interface KindMeta {
  label: string;
  shortLabel: string;
  targetLabel: string;
  placeholder: string;
  hint: string;
}

const KIND_META: Record<MacroKind, KindMeta> = {
  app: {
    label: 'Aplicación / Programa',
    shortLabel: 'App',
    targetLabel: 'Programa o ejecutable',
    placeholder: 'notepad.exe o C:\\Program Files\\App\\app.exe',
    hint: 'Nombre del ejecutable (notepad.exe) o ruta completa del programa.',
  },
  url: {
    label: 'Sitio web / URL',
    shortLabel: 'URL',
    targetLabel: 'Dirección web',
    placeholder: 'https://ejemplo.com',
    hint: 'Debe empezar con http:// o https:// y se abrirá en el navegador del PC.',
  },
  folder: {
    label: 'Carpeta',
    shortLabel: 'Carpeta',
    targetLabel: 'Ruta de la carpeta',
    placeholder: '%USERPROFILE%\\Descargas',
    hint: 'Ruta de carpeta. Admite variables de entorno como %APPDATA% y ~.',
  },
  hotkey: {
    label: 'Atajo de teclado',
    shortLabel: 'Atajo',
    targetLabel: 'Combinación de teclas',
    placeholder: 'ctrl+shift+s',
    hint: 'Combina teclas con +: ctrl, shift, alt, win, letras, números, F1-F12, enter...',
  },
  text: {
    label: 'Escribir texto',
    shortLabel: 'Texto',
    targetLabel: 'Texto a escribir',
    placeholder: 'Hola mundo',
    hint: 'Se copia al portapapeles del PC y se pega en la ventana activa.',
  },
};

const ICON_CHOICES = [
  'rocket',
  'macros',
  'globe',
  'folder',
  'apps',
  'keyboard',
  'terminal',
  'gamepad',
  'play',
  'camera',
  'library',
  'system',
  'mic',
  'shield',
  'moon',
  'bell',
  'send',
  'link',
];

const COLOR_CHOICES = [
  '#f59e0b',
  '#38bdf8',
  '#10b981',
  '#6366f1',
  '#ef4444',
  '#ec4899',
  '#a855f7',
  '#14b8a6',
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRunTime(at: number): string {
  try {
    return new Date(at).toLocaleTimeString('es-CO', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export class MacrosViewController {
  private root: HTMLElement | null = null;
  private lastSignature = '';
  private editingId: string | null = null;
  private selectedIcon = 'rocket';
  private selectedColor = '#f59e0b';

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.lastSignature = '';
    this.editingId = null;
    this.selectedIcon = 'rocket';
    this.selectedColor = '#f59e0b';

    const iconPickerHtml = ICON_CHOICES.map(
      (icon) =>
        `<button type="button" class="macro-icon-opt" data-icon="${icon}" title="${icon}">${getModuleIcon(icon)}</button>`
    ).join('');
    const colorPickerHtml = COLOR_CHOICES.map(
      (color) =>
        `<button type="button" class="macro-color-opt" data-color="${color}" style="background:${color};" title="${color}" aria-label="Color ${color}"></button>`
    ).join('');

    container.innerHTML = `
      <div class="macros-view">
        <div class="yt-subbar macros-subbar">
          <button type="button" class="back-btn" id="macrosBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>
          <div class="yt-brand macros-brand">
            <span class="yt-logo macros-logo">${ICONS.macros}</span>
            <span>Macros &amp; Lanzador</span>
            <span class="macros-count-pill" id="macrosCountPill">0 botones</span>
          </div>
          <div class="yt-subbar-actions macros-subbar-actions">
            <button type="button" class="chip-btn" id="macrosRefreshBtn" title="Actualizar botones">
              <span class="btn-svg">${ICONS.refresh}</span>
              <span class="macros-btn-label">Refrescar</span>
            </button>
            <button type="button" class="chip-btn macros-add-btn" id="macrosAddBtn">
              <span class="btn-svg">${ICONS.plus}</span>
              <span>Nuevo botón</span>
            </button>
          </div>
        </div>

        <div class="macros-body">
          <section class="macros-main-col">
            <div class="macros-grid" id="macrosGrid"></div>
          </section>

          <aside class="macros-side-col">
            <div class="macros-side-head">
              <h3>🕘 Actividad reciente</h3>
              <span class="macros-runs-sub" id="macrosRunsSub">Sin ejecuciones</span>
            </div>
            <div class="macros-runs-list" id="macrosRunsList"></div>
          </aside>
        </div>

        <!-- Modal Nuevo / Editar Botón -->
        <div class="modal-backdrop" id="macroFormModal">
          <div class="modal modal-wide macro-form-modal">
            <div class="modal-head-row">
              <h3 id="macroFormTitle">➕ Nuevo botón</h3>
              <button type="button" class="modal-btn" id="macroFormCloseBtn">✕</button>
            </div>
            <form class="macro-form" id="macroForm">
              <div class="macro-form-grid">
                <label class="macro-field">
                  <span>Nombre</span>
                  <input type="text" id="macroNameInput" maxlength="60" placeholder="Ej: Abrir Notas" required />
                </label>
                <label class="macro-field">
                  <span>Subtítulo (opcional)</span>
                  <input type="text" id="macroSubInput" maxlength="90" placeholder="Ej: Bloc de notas" />
                </label>
              </div>

              <label class="macro-field">
                <span>Tipo de acción</span>
                <select id="macroKindSelect" class="cam-select macro-select">
                  <option value="app">Aplicación / Programa</option>
                  <option value="url">Sitio web / URL</option>
                  <option value="folder">Carpeta</option>
                  <option value="hotkey">Atajo de teclado</option>
                  <option value="text">Escribir texto</option>
                </select>
              </label>

              <label class="macro-field">
                <span id="macroTargetLabel">Programa o ejecutable</span>
                <input type="text" id="macroTargetInput" maxlength="2000" placeholder="notepad.exe o C:\\Program Files\\App\\app.exe" required />
                <small class="macro-hint" id="macroTargetHint"></small>
              </label>

              <div class="macro-app-only" id="macroAppFields">
                <label class="macro-field">
                  <span>Argumentos (uno por línea, opcional)</span>
                  <textarea id="macroArgsInput" rows="2" placeholder="--modo-oscuro"></textarea>
                </label>
                <label class="macro-field">
                  <span>Carpeta de trabajo (opcional)</span>
                  <input type="text" id="macroWorkDirInput" maxlength="512" placeholder="C:\\Users\\TuUsuario\\Proyectos" />
                </label>
              </div>

              <div class="macro-field">
                <span>Icono</span>
                <div class="macro-icon-picker" id="macroIconPicker">${iconPickerHtml}</div>
              </div>

              <div class="macro-field">
                <span>Color</span>
                <div class="macro-color-picker" id="macroColorPicker">${colorPickerHtml}</div>
              </div>

              <div class="modal-actions macro-form-actions">
                <button type="button" class="modal-btn" id="macroCancelBtn">Cancelar</button>
                <button type="submit" class="modal-btn primary" id="macroSaveBtn">Guardar botón</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `;

    this.bindEvents(store);
    this.update(store);
  }

  private getEl<T extends Element = HTMLElement>(selector: string): T | null {
    return this.root?.querySelector<T>(selector) ?? null;
  }

  private syncKindFields(): void {
    const kindSelect = this.getEl<HTMLSelectElement>('#macroKindSelect');
    const targetLabel = this.getEl('#macroTargetLabel');
    const targetInput = this.getEl<HTMLInputElement>('#macroTargetInput');
    const targetHint = this.getEl('#macroTargetHint');
    const appFields = this.getEl('#macroAppFields');
    if (!kindSelect || !targetLabel || !targetInput || !targetHint) return;

    const rawKind = kindSelect.value as MacroKind;
    const meta = KIND_META[rawKind] || KIND_META.app;
    targetLabel.textContent = meta.targetLabel;
    targetInput.placeholder = meta.placeholder;
    targetHint.textContent = meta.hint;
    if (appFields) {
      appFields.style.display = rawKind === 'app' ? 'flex' : 'none';
    }
  }

  private updatePickerSelection(): void {
    this.root?.querySelectorAll<HTMLElement>('.macro-icon-opt').forEach((el) => {
      el.classList.toggle('active', el.dataset.icon === this.selectedIcon);
    });
    this.root?.querySelectorAll<HTMLElement>('.macro-color-opt').forEach((el) => {
      el.classList.toggle('active', el.dataset.color === this.selectedColor);
    });
  }

  private openForm(macro?: MacroItem): void {
    const modal = this.getEl('#macroFormModal');
    if (!modal) return;

    this.editingId = macro?.id || null;
    const title = this.getEl('#macroFormTitle');
    if (title) {
      title.textContent = macro ? `✏️ Editar "${macro.name}"` : '➕ Nuevo botón';
    }

    const nameInput = this.getEl<HTMLInputElement>('#macroNameInput');
    const subInput = this.getEl<HTMLInputElement>('#macroSubInput');
    const kindSelect = this.getEl<HTMLSelectElement>('#macroKindSelect');
    const targetInput = this.getEl<HTMLInputElement>('#macroTargetInput');
    const argsInput = this.getEl<HTMLTextAreaElement>('#macroArgsInput');
    const workDirInput = this.getEl<HTMLInputElement>('#macroWorkDirInput');

    if (nameInput) nameInput.value = macro?.name || '';
    if (subInput) subInput.value = macro?.subtitle || '';
    if (kindSelect) kindSelect.value = macro?.kind || 'app';
    if (targetInput) targetInput.value = macro?.target || '';
    if (argsInput) argsInput.value = (macro?.args || []).join('\n');
    if (workDirInput) workDirInput.value = macro?.workingDir || '';
    this.selectedIcon = macro?.icon || 'rocket';
    this.selectedColor = macro?.color || '#f59e0b';

    if (!ICON_CHOICES.includes(this.selectedIcon)) {
      this.selectedIcon = 'rocket';
    }
    this.updatePickerSelection();
    this.syncKindFields();
    modal.classList.add('open');
  }

  private closeForm(): void {
    this.editingId = null;
    this.getEl('#macroFormModal')?.classList.remove('open');
  }

  private bindEvents(store: AppStore): void {
    this.getEl('#macrosBackBtn')?.addEventListener('click', () => {
      this.unmount();
      store.goHome();
    });

    this.getEl('#macrosAddBtn')?.addEventListener('click', () => {
      this.openForm();
    });

    this.getEl('#macrosRefreshBtn')?.addEventListener('click', () => {
      void store.triggerAction('macros', 'refresh', undefined, true);
    });

    const grid = this.getEl('#macrosGrid');
    grid?.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;

      if (target.closest('[data-empty-add]')) {
        this.openForm();
        return;
      }

      const editBtn = target.closest<HTMLElement>('[data-edit]');
      if (editBtn) {
        const macro = store
          .getMacrosState()
          .macros.find((m) => m.id === editBtn.dataset.edit);
        if (macro) this.openForm(macro);
        return;
      }

      const deleteBtn = target.closest<HTMLElement>('[data-delete]');
      if (deleteBtn) {
        const id = deleteBtn.dataset.delete || '';
        const macro = store.getMacrosState().macros.find((m) => m.id === id);
        if (!macro) return;
        if (confirm(`¿Eliminar el botón "${macro.name}"?`)) {
          void store.triggerAction('macros', 'delete_macro', { id });
        }
        return;
      }

      const leftBtn = target.closest<HTMLElement>('[data-move-left]');
      if (leftBtn) {
        this.moveMacro(store, leftBtn.dataset.moveLeft || '', -1);
        return;
      }

      const rightBtn = target.closest<HTMLElement>('[data-move-right]');
      if (rightBtn) {
        this.moveMacro(store, rightBtn.dataset.moveRight || '', 1);
        return;
      }

      const runBtn = target.closest<HTMLElement>('[data-run]');
      if (runBtn) {
        void this.runMacro(store, runBtn.dataset.run || '', runBtn);
      }
    });

    const kindSelect = this.getEl<HTMLSelectElement>('#macroKindSelect');
    kindSelect?.addEventListener('change', () => this.syncKindFields());

    const iconPicker = this.getEl('#macroIconPicker');
    iconPicker?.addEventListener('click', (event) => {
      const btn = (event.target as HTMLElement).closest<HTMLElement>('[data-icon]');
      if (!btn?.dataset.icon) return;
      this.selectedIcon = btn.dataset.icon;
      this.updatePickerSelection();
    });

    const colorPicker = this.getEl('#macroColorPicker');
    colorPicker?.addEventListener('click', (event) => {
      const btn = (event.target as HTMLElement).closest<HTMLElement>('[data-color]');
      if (!btn?.dataset.color) return;
      this.selectedColor = btn.dataset.color;
      this.updatePickerSelection();
    });

    const modal = this.getEl('#macroFormModal');
    this.getEl('#macroFormCloseBtn')?.addEventListener('click', () => this.closeForm());
    this.getEl('#macroCancelBtn')?.addEventListener('click', () => this.closeForm());
    modal?.addEventListener('click', (event) => {
      if (event.target === modal) this.closeForm();
    });

    const form = this.getEl<HTMLFormElement>('#macroForm');
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const saveBtn = this.getEl<HTMLButtonElement>('#macroSaveBtn');
      if (saveBtn?.disabled) return;

      const nameInput = this.getEl<HTMLInputElement>('#macroNameInput');
      const subInput = this.getEl<HTMLInputElement>('#macroSubInput');
      const kindSelectEl = this.getEl<HTMLSelectElement>('#macroKindSelect');
      const targetInput = this.getEl<HTMLInputElement>('#macroTargetInput');
      const argsInput = this.getEl<HTMLTextAreaElement>('#macroArgsInput');
      const workDirInput = this.getEl<HTMLInputElement>('#macroWorkDirInput');
      if (!nameInput || !kindSelectEl || !targetInput) return;

      const kind = (kindSelectEl.value as MacroKind) || 'app';
      const args =
        kind === 'app'
          ? argsInput?.value
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean) || []
          : [];

      if (saveBtn) saveBtn.disabled = true;
      try {
        const res = await store.triggerAction('macros', 'save_macro', {
          id: this.editingId || undefined,
          name: nameInput.value,
          subtitle: subInput?.value || '',
          icon: this.selectedIcon,
          color: this.selectedColor,
          kind,
          target: targetInput.value,
          args,
          workingDir: kind === 'app' ? workDirInput?.value || '' : '',
        });
        if (res.ok) {
          this.closeForm();
          this.lastSignature = '';
          this.update(store);
        }
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }

  private async runMacro(
    store: AppStore,
    id: string,
    runBtn: HTMLElement
  ): Promise<void> {
    if (!id) return;
    const card = runBtn.closest<HTMLElement>('.macro-card');
    if (card?.dataset.running === '1') return;
    if (card) {
      card.dataset.running = '1';
      card.classList.add('is-running');
    }
    try {
      await store.triggerAction('macros', 'run_macro', { id });
    } finally {
      if (card) {
        delete card.dataset.running;
        card.classList.remove('is-running');
      }
    }
  }

  private moveMacro(store: AppStore, id: string, direction: -1 | 1): void {
    const ids = store.getMacrosState().macros.map((m) => m.id);
    const idx = ids.indexOf(id);
    const nextIdx = idx + direction;
    if (idx < 0 || nextIdx < 0 || nextIdx >= ids.length) return;
    const next = [...ids];
    [next[idx], next[nextIdx]] = [next[nextIdx], next[idx]];
    void store.triggerAction('macros', 'reorder_macros', { ids: next }, true);
  }

  update(store: AppStore): void {
    const state = store.getMacrosState();
    const macros = state.macros || [];
    const runs = state.recentRuns || [];

    const signature = JSON.stringify([
      state.updatedAt,
      macros.map((m) => [
        m.id,
        m.name,
        m.subtitle,
        m.icon,
        m.color,
        m.kind,
        m.runCount,
        m.lastRunAt,
      ]),
      runs.map((r) => r.id),
    ]);
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;

    const countPill = this.getEl('#macrosCountPill');
    if (countPill) {
      countPill.textContent = `${macros.length} ${macros.length === 1 ? 'botón' : 'botones'}`;
    }

    const grid = this.getEl('#macrosGrid');
    if (grid) {
      if (macros.length === 0) {
        grid.innerHTML = `
          <div class="macros-empty">
            <div class="macros-empty-icon">${ICONS.macros}</div>
            <h3>Tu lanzador está vacío</h3>
            <p>Crea botones para abrir aplicaciones, sitios web, carpetas o enviar atajos de teclado a tu PC.</p>
            <button type="button" class="modal-btn primary" data-empty-add>➕ Crear primer botón</button>
          </div>
        `;
      } else {
        grid.innerHTML = macros
          .map((macro, index) => {
            const meta = KIND_META[macro.kind] || KIND_META.app;
            const disabledLeft = index === 0 ? 'disabled' : '';
            const disabledRight = index === macros.length - 1 ? 'disabled' : '';
            return `
              <div class="macro-card" data-macro-id="${escapeHtml(macro.id)}" style="--macro-color:${escapeHtml(macro.color)};">
                <button type="button" class="macro-run-btn" data-run="${escapeHtml(macro.id)}" title="Ejecutar ${escapeHtml(macro.name)}">
                  <span class="macro-card-top">
                    <span class="macro-card-icon">${getModuleIcon(macro.icon)}</span>
                    <span class="macro-kind-chip">${meta.shortLabel}</span>
                  </span>
                  <span class="macro-card-name">${escapeHtml(macro.name)}</span>
                  <span class="macro-card-sub">${escapeHtml(macro.subtitle)}</span>
                  <span class="macro-card-meta">▶ Ejecutar${macro.runCount > 0 ? ` • ${macro.runCount}×` : ''}</span>
                </button>
                <div class="macro-card-actions">
                  <button type="button" class="macro-mini-btn" data-move-left="${escapeHtml(macro.id)}" title="Mover antes" ${disabledLeft}>${ICONS.arrowLeft}</button>
                  <button type="button" class="macro-mini-btn" data-edit="${escapeHtml(macro.id)}" title="Editar botón">${ICONS.edit}</button>
                  <button type="button" class="macro-mini-btn danger" data-delete="${escapeHtml(macro.id)}" title="Eliminar botón">${ICONS.trash}</button>
                  <button type="button" class="macro-mini-btn" data-move-right="${escapeHtml(macro.id)}" title="Mover después" ${disabledRight}>${ICONS.arrowRight}</button>
                </div>
              </div>
            `;
          })
          .join('');
      }
    }

    const runsSub = this.getEl('#macrosRunsSub');
    if (runsSub) {
      runsSub.textContent =
        runs.length > 0
          ? `${runs.length} ${runs.length === 1 ? 'ejecución' : 'ejecuciones'}`
          : 'Sin ejecuciones';
    }

    const runsList = this.getEl('#macrosRunsList');
    if (runsList) {
      if (runs.length === 0) {
        runsList.innerHTML = `<div class="macros-runs-empty">Aún no has ejecutado ningún botón.</div>`;
      } else {
        runsList.innerHTML = runs
          .map(
            (run) => `
              <div class="macro-run-item ${run.success ? 'ok' : 'fail'}">
                <span class="macro-run-dot"></span>
                <div class="macro-run-meta">
                  <strong>${escapeHtml(run.macroName)}</strong>
                  <span>${escapeHtml(run.message)}</span>
                </div>
                <span class="macro-run-time">${escapeHtml(formatRunTime(run.at))}</span>
              </div>
            `
          )
          .join('');
      }
    }
  }

  unmount(): void {
    this.root = null;
    this.lastSignature = '';
    this.editingId = null;
  }
}
