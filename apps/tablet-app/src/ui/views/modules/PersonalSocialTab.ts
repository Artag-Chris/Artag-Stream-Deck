import type { PersonalState } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderPersonalSocialTab(
  body: HTMLElement,
  store: AppStore,
  state: PersonalState
): void {
  if (!state.authenticated) {
    body.innerHTML = `<div class="personal-empty">Inicia sesión en la pestaña <strong>Conexión</strong> para cargar métricas e ideas de <code>social-harness</code>.</div>`;
    return;
  }

  const sc = state.social;
  body.innerHTML = `
    ${sc.lastError ? `<div class="personal-error">${escapeHtml(sc.lastError)}</div>` : ''}
    <div class="personal-toolbar">
      ${
        sc.profiles.length > 0
          ? `<select id="personalSocialProfileSel" style="padding:0.45rem 0.7rem;border-radius:10px;border:1px solid rgba(148,163,184,0.28);background:rgba(2,6,23,0.7);color:#f8fafc;">
              ${sc.profiles.map((p) => `<option value="${escapeHtml(p.id)}"${p.id === sc.activeProfileId ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
            </select>`
          : ''
      }
      <button type="button" class="modal-btn" id="personalSocialRefreshBtn">↻ Cargar redes</button>
      ${sc.activeProfileId ? `<button type="button" class="modal-btn primary" id="personalSocialRunBtn">▶ Correr ciclo</button>` : ''}
    </div>

    ${
      sc.growth.length
        ? `<div class="personal-stats">
            ${sc.growth
              .map(
                (g) => `
              <div class="personal-stat">
                <strong>${g.followers !== null ? g.followers.toLocaleString('es-CO') : '—'}</strong>
                <span>${escapeHtml(g.platform)}${g.handle ? ` · ${escapeHtml(g.handle)}` : ''}${g.deltaFollowers !== null ? ` (${g.deltaFollowers >= 0 ? '+' : ''}${g.deltaFollowers})` : ''}</span>
              </div>
            `
              )
              .join('')}
          </div>`
        : ''
    }

    <form class="personal-form" id="personalSocialInspForm">
      <strong>Enviar inspiración rápida</strong>
      <input type="text" id="personalInspText" placeholder="Idea rápida o nota para tu contenido..." />
      <input type="url" id="personalInspUrl" placeholder="URL de referencia (TikTok, YouTube, artículo) opcional" />
      <div class="personal-actions">
        <button type="submit" class="modal-btn primary">Guardar inspiración</button>
      </div>
    </form>

    <div class="personal-list" id="personalSocialIdeas"></div>
    ${sc.signals.length ? `<h3 style="margin:0.35rem 0 0;font-size:0.9rem;opacity:0.85;">Tendencias recientes</h3><div class="personal-list" id="personalSocialSignals"></div>` : ''}
  `;

  body.querySelector<HTMLSelectElement>('#personalSocialProfileSel')?.addEventListener('change', (e) => {
    const profileId = (e.target as HTMLSelectElement).value;
    void store.triggerAction('personal', 'social_select_profile', { profileId });
  });
  body.querySelector('#personalSocialRefreshBtn')?.addEventListener('click', () => {
    void store.triggerAction('personal', 'social_refresh');
  });
  body.querySelector('#personalSocialRunBtn')?.addEventListener('click', () => {
    void store.triggerAction('personal', 'social_run_cycle', { profileId: sc.activeProfileId });
  });
  body.querySelector('#personalSocialInspForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = (body.querySelector('#personalInspText') as HTMLInputElement).value.trim();
    const url = (body.querySelector('#personalInspUrl') as HTMLInputElement).value.trim();
    if (!text && !url) return;
    void store.triggerAction('personal', 'social_add_inspiration', {
      profileId: sc.activeProfileId,
      text,
      url: url || undefined,
    });
  });

  const ideasEl = body.querySelector<HTMLElement>('#personalSocialIdeas');
  if (ideasEl) {
    if (!sc.ideas.length) {
      ideasEl.innerHTML = `<div class="personal-empty">Aún no hay ideas cargadas. Pulsa <strong>Cargar redes</strong> o <strong>Correr ciclo</strong>.</div>`;
    } else {
      for (const idea of sc.ideas) {
        const card = document.createElement('div');
        card.className = 'personal-card';
        card.innerHTML = `
          <div class="personal-card-top">
            <div>
              <h3 class="personal-card-title">${escapeHtml(idea.title)}</h3>
              <div class="personal-card-meta">${escapeHtml(idea.hook || idea.format || '')}</div>
            </div>
            ${idea.platform ? `<span class="personal-chip">${escapeHtml(idea.platform)}</span>` : ''}
          </div>
          <div class="personal-chips">
            <span class="personal-chip">${escapeHtml(idea.status)}</span>
            ${idea.format ? `<span class="personal-chip">${escapeHtml(idea.format)}</span>` : ''}
            ${idea.hasDraft ? `<span class="personal-chip">Borrador listo</span>` : ''}
          </div>
          ${idea.draftPreview ? `<pre class="personal-body">${escapeHtml(idea.draftPreview)}</pre>` : ''}
          <div class="personal-actions">
            <button type="button" class="modal-btn primary" data-req-draft>${idea.hasDraft ? 'Regenerar borrador' : 'Pedir borrador'}</button>
            ${idea.draftPreview ? `<button type="button" class="modal-btn" data-copy-draft>Copiar caption</button>` : ''}
            <button type="button" class="modal-btn" data-mark-pub>Publicada</button>
          </div>
        `;
        card.querySelector('[data-req-draft]')?.addEventListener('click', () => {
          void store.triggerAction('personal', 'social_request_draft', { ideaId: idea.id });
        });
        card.querySelector('[data-copy-draft]')?.addEventListener('click', () => {
          void navigator.clipboard?.writeText(idea.draftPreview);
        });
        card.querySelector('[data-mark-pub]')?.addEventListener('click', () => {
          void store.triggerAction('personal', 'social_mark_published', { ideaId: idea.id });
        });
        ideasEl.appendChild(card);
      }
    }
  }

  const sigEl = body.querySelector<HTMLElement>('#personalSocialSignals');
  if (sigEl) {
    for (const s of sc.signals) {
      const card = document.createElement('div');
      card.className = 'personal-card';
      card.innerHTML = `
        <div class="personal-card-top">
          <div>
            <h3 class="personal-card-title">${escapeHtml(s.title)}</h3>
            <div class="personal-card-meta">${escapeHtml(s.sourceName)}</div>
          </div>
          ${s.score !== null ? `<span class="personal-score">${s.score}</span>` : ''}
        </div>
        ${s.url ? `<div class="personal-actions"><button type="button" class="modal-btn" data-open-sig>Abrir ↗</button></div>` : ''}
      `;
      card.querySelector('[data-open-sig]')?.addEventListener('click', () => {
        window.open(s.url, '_blank', 'noopener');
      });
      sigEl.appendChild(card);
    }
  }
}
