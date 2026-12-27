export interface QuickPromptItem {
  id: string;
  label: string;
  text: string;
}

const STORAGE_KEY = 'artag.agents.quickPrompts.v1';

const DEFAULT_PROMPTS: QuickPromptItem[] = [
  { id: 'cont', label: 'Continúa', text: 'Continúa con el siguiente paso.' },
  { id: 'tests', label: 'Tests', text: 'Corre los tests y verifica que todo pase.' },
  { id: 'commit', label: 'Commit + push', text: 'Haz commit y push de estos cambios.' },
  { id: 'explain', label: '¿Qué falló?', text: 'Explica qué falló y cómo lo arreglaste.' },
  { id: 'summary', label: 'Resumen 3 pts', text: 'Resúmelo en 3 puntos concretos.' },
];

export function loadQuickPrompts(): QuickPromptItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_PROMPTS];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_PROMPTS];
    const valid = parsed.filter(
      (item): item is QuickPromptItem =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as QuickPromptItem).id === 'string' &&
        typeof (item as QuickPromptItem).label === 'string' &&
        typeof (item as QuickPromptItem).text === 'string'
    );
    return valid.length > 0 ? valid : [...DEFAULT_PROMPTS];
  } catch {
    return [...DEFAULT_PROMPTS];
  }
}

export function saveQuickPrompts(items: QuickPromptItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function mountAgentsQuickPrompts(
  container: HTMLElement,
  promptInput: HTMLTextAreaElement | null
): void {
  const render = () => {
    const items = loadQuickPrompts();
    container.innerHTML = `
      <div class="ag-quick-chips">
        ${items
          .map(
            (item) => `
          <button type="button" class="ag-quick-chip" data-qp-id="${escapeHtml(item.id)}" title="${escapeHtml(item.text)}">
            ${escapeHtml(item.label)}
          </button>
        `
          )
          .join('')}
        <button type="button" class="ag-quick-chip ag-quick-add" id="agQuickPromptAddBtn" title="Guardar el texto actual como acceso rápido">+ Guardar</button>
      </div>
    `;

    container.querySelectorAll<HTMLButtonElement>('[data-qp-id]').forEach((btn) => {
      let pressTimer: ReturnType<typeof setTimeout> | null = null;
      let longPressed = false;
      const id = btn.dataset.qpId || '';
      const item = items.find((i) => i.id === id);
      if (!item) return;

      btn.addEventListener('pointerdown', () => {
        longPressed = false;
        pressTimer = setTimeout(() => {
          longPressed = true;
          if (confirm(`¿Quitar el prompt rápido "${item.label}"?`)) {
            saveQuickPrompts(loadQuickPrompts().filter((p) => p.id !== id));
            render();
          }
        }, 600);
      });
      const clearTimer = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      };
      btn.addEventListener('pointerup', clearTimer);
      btn.addEventListener('pointerleave', clearTimer);
      btn.addEventListener('pointercancel', clearTimer);

      btn.addEventListener('click', () => {
        if (longPressed || !promptInput) return;
        const cur = promptInput.value.trim();
        promptInput.value = cur ? `${cur}\n${item.text}` : item.text;
        promptInput.focus();
      });
    });

    container.querySelector('#agQuickPromptAddBtn')?.addEventListener('click', () => {
      const currentText = promptInput?.value.trim() || '';
      const text = currentText || prompt('Texto del nuevo prompt rápido:')?.trim() || '';
      if (!text) return;
      const defaultLabel = text.length > 18 ? `${text.slice(0, 16)}…` : text;
      const label = prompt('Nombre corto para el botón:', defaultLabel)?.trim();
      if (!label) return;
      const next = [
        ...loadQuickPrompts(),
        { id: `qp_${Date.now()}`, label: label.slice(0, 24), text },
      ];
      saveQuickPrompts(next);
      render();
    });
  };

  render();
}
