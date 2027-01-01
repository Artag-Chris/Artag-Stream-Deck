import type { DaVinciState } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { escapeHtml } from '../../utils/html';

export function renderDaVinciVideoFactory(
  container: HTMLElement | null,
  store: AppStore,
  state: DaVinciState
): void {
  if (!container) return;
  const brief = state.lastVideoBrief;

  container.innerHTML = `
    <div class="dv-card">
      <h3>🎬 Fábrica de Videos con IA (Guion + Storyboard)</h3>
      <form class="dv-factory-form" id="dvFactoryForm" style="display:flex;flex-wrap:wrap;gap:0.45rem;">
        <input
          type="text"
          id="dvFactoryTopic"
          placeholder="Idea del video (ej: Cómo convertí celulares viejos en cámaras H.264 para OBS)"
          value="${escapeHtml(brief?.topic || '')}"
          style="flex:1 1 220px;min-width:0;padding:0.5rem 0.7rem;border-radius:10px;border:1px solid rgba(148,163,184,0.28);background:rgba(2,6,23,0.72);color:#f8fafc;font-size:0.84rem;"
        />
        <select id="dvFactoryFormat" style="padding:0.5rem 0.65rem;border-radius:10px;border:1px solid rgba(148,163,184,0.28);background:rgba(2,6,23,0.72);color:#f8fafc;font-size:0.82rem;">
          <option value="youtube_long" ${brief?.format !== 'short_vertical' ? 'selected' : ''}>YouTube 16:9</option>
          <option value="short_vertical" ${brief?.format === 'short_vertical' ? 'selected' : ''}>Short 9:16</option>
        </select>
        <button type="submit" class="dv-btn dv-btn-primary">Generar plan</button>
      </form>

      ${
        brief
          ? `
            <div style="display:flex;flex-direction:column;gap:0.45rem;margin-top:0.25rem;">
              <div style="font-size:0.86rem;"><strong>Título:</strong> ${escapeHtml(brief.title)}</div>
              <div style="font-size:0.78rem;opacity:0.82;"><strong>Hook:</strong> ${escapeHtml(brief.hook)}</div>
              <div style="display:flex;flex-direction:column;gap:0.28rem;">
                ${brief.scenes
                  .map(
                    (s) =>
                      `<div style="font-size:0.76rem;padding:0.35rem 0.55rem;border-radius:8px;background:rgba(2,6,23,0.52);border:1px solid rgba(148,163,184,0.14);"><strong>${escapeHtml(s.timecode)}</strong> • ${escapeHtml(s.label)} <span style="opacity:0.68;">[${escapeHtml(s.source)}]</span> — ${escapeHtml(s.notes)}</div>`
                  )
                  .join('')}
              </div>
              <div class="dv-edit-ops">
                <button type="button" class="dv-btn" id="dvCopyChaptersBtn">📋 Copiar Capítulos YT</button>
                <button type="button" class="dv-btn" id="dvCopyCanvaBtn">🎨 Prompt Canva</button>
                <button type="button" class="dv-btn" id="dvCopyInvideoBtn">🎥 Prompt InVideo IA</button>
              </div>
            </div>
          `
          : `<p class="dv-sub" style="margin:0;">Escribe una idea y te genero capítulos YouTube, storyboard multi-cámara y prompts listos para <strong>Canva</strong> e <strong>InVideo</strong>.</p>`
      }
    </div>
  `;

  container.querySelector('#dvFactoryForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const topic = container.querySelector<HTMLInputElement>('#dvFactoryTopic')?.value.trim() || '';
    const format = container.querySelector<HTMLSelectElement>('#dvFactoryFormat')?.value || 'youtube_long';
    if (!topic) {
      store.showToast('Escribe la idea del video primero', true);
      return;
    }
    void store.triggerAction('davinci', 'generate_video_brief', { topic, format });
  });

  const copy = (text: string, label: string) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => store.showToast(`${label} copiado`))
      .catch(() => store.showToast('No se pudo copiar', true));
  };
  container.querySelector('#dvCopyChaptersBtn')?.addEventListener('click', () => {
    if (brief) copy(brief.chaptersText, 'Capítulos YT');
  });
  container.querySelector('#dvCopyCanvaBtn')?.addEventListener('click', () => {
    if (brief) copy(brief.thumbnailPrompt, 'Prompt Canva');
  });
  container.querySelector('#dvCopyInvideoBtn')?.addEventListener('click', () => {
    if (brief) copy(brief.invideoPrompt, 'Prompt InVideo IA');
  });
}
