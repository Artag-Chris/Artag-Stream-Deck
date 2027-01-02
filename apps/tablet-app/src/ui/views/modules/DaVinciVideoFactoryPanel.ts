import type {
  DaVinciState,
  VideoFactoryPhaseId,
  VideoFactoryPhaseStatus,
} from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { escapeAttr, escapeHtml } from '../../utils/html';

const PHASE_LABELS: Record<VideoFactoryPhaseId, string> = {
  benchmark: '0. Benchmark',
  titles_hook: '1. Títulos y Hook',
  script_storyboard: '2. Guion y Ritmo',
  design_thumbnail: '3. Arte y Tipografía',
  asset_audit: '4. Auditoría Media',
  assembly_audio: '5. Montaje y Audio',
  final_qa: '6. QA Final',
};

const STATUS_BADGE: Record<VideoFactoryPhaseStatus, { icon: string; color: string; label: string }> = {
  pending: { icon: '⏳', color: '#94a3b8', label: 'Pendiente' },
  running: { icon: '⚙️', color: '#38bdf8', label: 'Generando' },
  auditing: { icon: '🔍', color: '#a78bfa', label: 'Auditando' },
  retrying: { icon: '↩️', color: '#f59e0b', label: 'Reintentando' },
  approved: { icon: '✅', color: '#22c55e', label: 'Aprobado' },
  needs_human_review: { icon: '⚠️', color: '#ef4444', label: 'Revisión' },
};

interface TitlesOutputShape {
  top3?: Array<{ title: string; score: number }>;
  thumbnailText?: string;
}

interface DesignOutputShape {
  thumbnailPrompt?: string;
  thumbnailVariants?: Array<{ id: string; concept: string; text: string; prompt: string }>;
  variationStyle?: {
    transitionStyle: string;
    subtitlePreset: string;
    hookAngle: string;
    colorMood: string;
  };
  displayFont?: string;
  bodyFont?: string;
}

export function renderDaVinciVideoFactory(
  container: HTMLElement | null,
  store: AppStore,
  state: DaVinciState
): void {
  if (!container) return;
  const brief = state.lastVideoBrief;
  const profiles = state.factoryProfiles ?? [];
  const activeJob = state.activeFactoryJob;
  const titlesOut = activeJob?.phases.find((p) => p.phase === 'titles_hook')
    ?.output as TitlesOutputShape | undefined;
  const designOut = activeJob?.phases.find((p) => p.phase === 'design_thumbnail')
    ?.output as DesignOutputShape | undefined;

  container.innerHTML = `
    <div class="dv-card">
      <h3>🏭 Fábrica de Videos Multi-Canal (Quality Gates)</h3>
      <form class="dv-factory-form" id="dvFactoryForm" style="display:flex;flex-wrap:wrap;gap:0.45rem;">
        <select id="dvFactoryChannel" style="padding:0.5rem 0.65rem;border-radius:10px;border:1px solid rgba(148,163,184,0.28);background:rgba(2,6,23,0.72);color:#f8fafc;font-size:0.82rem;">
          ${
            profiles.length > 0
              ? profiles
                  .map(
                    (p) =>
                      `<option value="${escapeAttr(p.id)}" ${activeJob?.channelId === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
                  )
                  .join('')
              : `<option value="artag-test-es">Canal Test ES</option>`
          }
        </select>
        <input
          type="text"
          id="dvFactoryTopic"
          placeholder="Idea del video (ej: Cómo convertí celulares viejos en cámaras H.264)"
          value="${escapeAttr(activeJob?.topic || brief?.topic || '')}"
          style="flex:1 1 210px;min-width:0;padding:0.5rem 0.7rem;border-radius:10px;border:1px solid rgba(148,163,184,0.28);background:rgba(2,6,23,0.72);color:#f8fafc;font-size:0.84rem;"
        />
        <select id="dvFactoryFormat" style="padding:0.5rem 0.65rem;border-radius:10px;border:1px solid rgba(148,163,184,0.28);background:rgba(2,6,23,0.72);color:#f8fafc;font-size:0.82rem;">
          <option value="short_vertical" ${(activeJob?.format ?? brief?.format) === 'short_vertical' ? 'selected' : ''}>Short 9:16</option>
          <option value="youtube_long" ${(activeJob?.format ?? brief?.format) !== 'short_vertical' ? 'selected' : ''}>YouTube 16:9</option>
        </select>
        <button type="submit" class="dv-btn dv-btn-primary">▶ Ejecutar 7 fases</button>
        <button type="button" class="dv-btn" id="dvQuickBriefBtn">⚡ Storyboard rápido</button>
      </form>

      ${
        activeJob
          ? `
            <div style="display:flex;flex-direction:column;gap:0.4rem;margin-top:0.35rem;">
              <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.35rem;font-size:0.8rem;">
                <span><strong>Estado:</strong> ${activeJob.status === 'completed' ? '✅ 7/7 Aprobadas' : activeJob.status === 'needs_human_review' ? '⚠️ Revisión humana' : '⚙️ En curso'}</span>
                <span style="opacity:0.7;">Canal: ${escapeHtml(activeJob.channelId)} • ${escapeHtml(activeJob.format === 'short_vertical' ? 'Short 9:16' : 'YouTube 16:9')} • ${activeJob.totalDurationMs ? `${(activeJob.totalDurationMs / 1000).toFixed(1)}s` : '—'} • ${activeJob.totalRetries ?? 0} reintentos</span>
              </div>

              <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));gap:0.35rem;">
                ${activeJob.phases
                  .map((p) => {
                    const b = STATUS_BADGE[p.status] ?? STATUS_BADGE.pending;
                    const lastVerdict = p.history[p.history.length - 1];
                    const fbCount =
                      (lastVerdict?.criticalFailures.length ?? 0) +
                      (lastVerdict?.actionableFeedback.length ?? 0);
                    return `
                      <div style="padding:0.45rem 0.55rem;border-radius:10px;background:rgba(2,6,23,0.58);border:1px solid ${b.color}55;display:flex;flex-direction:column;gap:0.2rem;">
                        <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.76rem;font-weight:600;">
                          <span>${b.icon} ${escapeHtml(PHASE_LABELS[p.phase])}</span>
                          <span style="color:${b.color};">${p.lastScore > 0 ? `${p.lastScore}/10` : b.label}</span>
                        </div>
                        <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.7rem;opacity:0.75;">
                          <span>Rondas: ${p.iterations}/${activeJob.maxIterations}${fbCount > 0 ? ` • ${fbCount} obs.` : ''}</span>
                          <button type="button" class="dv-btn" data-dv-retry-phase="${escapeAttr(p.phase)}" style="padding:0.15rem 0.4rem;font-size:0.68rem;">↻</button>
                        </div>
                        ${
                          lastVerdict && lastVerdict.actionableFeedback.length > 0
                            ? `<div style="font-size:0.68rem;color:#fcd34d;opacity:0.9;">${escapeHtml(lastVerdict.actionableFeedback[0])}</div>`
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>

              ${
                titlesOut?.top3 && titlesOut.top3.length > 0
                  ? `
                    <div style="padding:0.45rem 0.6rem;border-radius:10px;background:rgba(2,6,23,0.48);border:1px solid rgba(148,163,184,0.18);">
                      <div style="font-size:0.76rem;font-weight:600;margin-bottom:0.25rem;">🏆 Top 3 Títulos (Miniatura: "${escapeHtml(titlesOut.thumbnailText || '')}")</div>
                      ${titlesOut.top3
                        .map(
                          (t, idx) =>
                            `<div style="font-size:0.74rem;opacity:0.9;">${idx + 1}. ${escapeHtml(t.title)} <span style="color:#38bdf8;">(${t.score}/10)</span></div>`
                        )
                        .join('')}
                    </div>
                  `
                  : ''
              }

              ${
                designOut?.variationStyle
                  ? `<div style="font-size:0.72rem;opacity:0.8;padding:0.35rem 0.55rem;border-radius:8px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.22);">🎲 <strong>Variation Pool:</strong> ${escapeHtml(designOut.variationStyle.transitionStyle)} • ${escapeHtml(designOut.variationStyle.subtitlePreset)} • ${escapeHtml(designOut.variationStyle.colorMood)}</div>`
                  : ''
              }

              ${
                designOut?.thumbnailVariants && designOut.thumbnailVariants.length > 0
                  ? `
                    <div class="dv-edit-ops">
                      ${designOut.thumbnailVariants
                        .map(
                          (v) =>
                            `<button type="button" class="dv-btn" data-dv-copy-thumb="${escapeAttr(v.id)}">🎨 Miniatura ${escapeHtml(v.id)} (${escapeHtml(v.concept)})</button>`
                        )
                        .join('')}
                    </div>
                  `
                  : designOut?.thumbnailPrompt
                    ? `
                      <div class="dv-edit-ops">
                        <button type="button" class="dv-btn" id="dvCopyFactoryThumbBtn">🎨 Copiar Prompt Miniatura (${escapeHtml(designOut.displayFont || 'Brand')})</button>
                      </div>
                    `
                    : ''
              }
            </div>
          `
          : `<p class="dv-sub" style="margin:0;">Elige un perfil de canal y ejecuta el pipeline de <strong>7 fases con agentes críticos</strong> (benchmark, títulos, ritmo, tipografía, auditoría media, audio y QA final).</p>`
      }

      ${
        brief
          ? `
            <div style="display:flex;flex-direction:column;gap:0.35rem;margin-top:0.5rem;padding-top:0.5rem;border-top:1px solid rgba(148,163,184,0.16);">
              <div style="font-size:0.8rem;"><strong>Storyboard rápido:</strong> ${escapeHtml(brief.title)}</div>
              <div class="dv-edit-ops">
                <button type="button" class="dv-btn" id="dvCopyChaptersBtn">📋 Capítulos YT</button>
                <button type="button" class="dv-btn" id="dvCopyCanvaBtn">🎨 Prompt Canva</button>
                <button type="button" class="dv-btn" id="dvCopyInvideoBtn">🎥 Prompt InVideo IA</button>
              </div>
            </div>
          `
          : ''
      }
    </div>
  `;

  container.querySelector('#dvFactoryForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const channelId = container.querySelector<HTMLSelectElement>('#dvFactoryChannel')?.value || 'artag-test-es';
    const topic = container.querySelector<HTMLInputElement>('#dvFactoryTopic')?.value.trim() || '';
    const format = container.querySelector<HTMLSelectElement>('#dvFactoryFormat')?.value || 'short_vertical';
    if (!topic) {
      store.showToast('Escribe la idea del video primero', true);
      return;
    }
    void store.triggerAction('davinci', 'run_video_factory', { channelId, topic, format });
  });

  container.querySelector('#dvQuickBriefBtn')?.addEventListener('click', () => {
    const topic = container.querySelector<HTMLInputElement>('#dvFactoryTopic')?.value.trim() || '';
    const format = container.querySelector<HTMLSelectElement>('#dvFactoryFormat')?.value || 'youtube_long';
    if (!topic) {
      store.showToast('Escribe la idea del video primero', true);
      return;
    }
    void store.triggerAction('davinci', 'generate_video_brief', { topic, format });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-dv-retry-phase]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!activeJob) return;
      void store.triggerAction('davinci', 'retry_factory_phase', {
        jobId: activeJob.id,
        phase: btn.dataset.dvRetryPhase,
      });
    });
  });

  const copy = (text: string, label: string) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => store.showToast(`${label} copiado`))
      .catch(() => store.showToast('No se pudo copiar', true));
  };
  container.querySelector('#dvCopyFactoryThumbBtn')?.addEventListener('click', () => {
    if (designOut?.thumbnailPrompt) copy(designOut.thumbnailPrompt, 'Prompt Miniatura');
  });
  container.querySelectorAll<HTMLButtonElement>('[data-dv-copy-thumb]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = designOut?.thumbnailVariants?.find((item) => item.id === btn.dataset.dvCopyThumb);
      if (v) copy(v.prompt, `Miniatura ${v.id}`);
    });
  });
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
