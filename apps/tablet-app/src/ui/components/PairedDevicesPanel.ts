import {
  buildHttpBaseUrl,
  resolveProfileAddress,
  type AppStore,
} from '../../application/AppStore';
import '../styles/paired-devices.css';

type DeviceRole = 'admin' | 'control' | 'viewer';

interface PairedDeviceDto {
  id: string;
  name: string;
  role?: DeviceRole;
  online?: boolean;
  createdAt: number;
  lastUsedAt?: number;
}

const ROLE_META: Record<DeviceRole, { label: string; short: string; desc: string }> = {
  viewer: {
    label: 'Solo ver',
    short: 'Viewer',
    desc: 'Ver estado y métricas',
  },
  control: {
    label: 'Controlar',
    short: 'Control',
    desc: 'YouTube, Steam, audio y apps',
  },
  admin: {
    label: 'Admin',
    short: 'Admin',
    desc: 'Todo: energía, terminal y roles',
  },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function authHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function formatLastSeen(ts?: number): string {
  if (!ts) return 'Sin actividad reciente';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Activo ahora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Hace ${diffHr} h`;
  const diffDays = Math.floor(diffHr / 24);
  return `Hace ${diffDays} d`;
}

export class PairedDevicesPanel {
  private loading = false;
  private currentDeviceId: string | null = null;
  private newCodeRole: DeviceRole = 'control';
  private generatedCode: { code: string; role: DeviceRole; expiresAt: number } | null = null;
  private confirmRevokeId: string | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly store: AppStore
  ) {}

  async refresh(): Promise<void> {
    if (this.loading) return;
    const profile = this.store.getActiveProfile();
    if (!profile) {
      this.container.innerHTML = '<div class="pd-empty">Selecciona un PC activo primero.</div>';
      return;
    }
    this.loading = true;
    this.container.innerHTML = '<div class="pd-empty">Cargando dispositivos vinculados...</div>';
    const baseUrl = buildHttpBaseUrl(resolveProfileAddress(profile));
    try {
      const res = await fetch(`${baseUrl}/api/devices`, {
        headers: authHeaders(profile.token),
      });
      if (!res.ok) {
        const msg =
          res.status === 403
            ? 'Este dispositivo no tiene permisos de Admin para gestionar roles.'
            : res.status === 401
              ? 'Vincula este dispositivo primero para ver los equipos.'
              : `No se pudo cargar (HTTP ${res.status}).`;
        this.container.innerHTML = `<div class="pd-empty">${escapeHtml(msg)}</div>`;
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        currentDeviceId?: string | null;
        devices?: PairedDeviceDto[];
      };
      this.currentDeviceId = data.currentDeviceId ?? null;
      const devices = Array.isArray(data.devices) ? data.devices : [];
      this.render(baseUrl, profile.token, devices);
    } catch {
      this.container.innerHTML = '<div class="pd-empty">No se pudo contactar al PC.</div>';
    } finally {
      this.loading = false;
    }
  }

  private render(baseUrl: string, token: string | undefined, devices: PairedDeviceDto[]): void {
    const cardsHtml = devices.length
      ? devices
          .map((d) => {
            const role: DeviceRole =
              d.role === 'admin' || d.role === 'control' || d.role === 'viewer'
                ? d.role
                : 'control';
            const meta = ROLE_META[role];
            const isConfirming = this.confirmRevokeId === d.id;
            const isSelf = Boolean(this.currentDeviceId && d.id === this.currentDeviceId);
            const statusText = d.online
              ? 'En línea ahora'
              : formatLastSeen(d.lastUsedAt);
            const selfBadge = isSelf
              ? ' <span class="pd-role-badge control" style="font-size:0.65rem;padding:0.1rem 0.4rem;">Este equipo</span>'
              : '';
            const dotColor = d.online ? '#22c55e' : 'rgba(148,163,184,0.45)';
            return `
              <div class="pd-card" data-dev-id="${escapeHtml(d.id)}">
                <div class="pd-card-top">
                  <div class="pd-card-meta">
                    <span class="pd-card-name"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${dotColor};margin-right:6px;vertical-align:middle;"></span>${escapeHtml(d.name)}${selfBadge}</span>
                    <span class="pd-card-sub">${escapeHtml(statusText)} · ${escapeHtml(meta.desc)}</span>
                  </div>
                  <button type="button" class="pd-copy-btn" data-rename-id="${escapeHtml(d.id)}" data-rename-cur="${escapeHtml(d.name)}" style="min-height:1.9rem;padding:0.2rem 0.55rem;font-size:0.7rem;" title="Renombrar dispositivo">Editar</button>
                  <span class="pd-role-badge ${role}">${escapeHtml(meta.label)}</span>
                </div>
                <div class="pd-card-controls">
                  <div class="pd-seg" role="group" aria-label="Rol de ${escapeHtml(d.name)}">
                    ${(['viewer', 'control', 'admin'] as DeviceRole[])
                      .map(
                        (opt) =>
                          `<button type="button" class="pd-seg-btn ${role === opt ? `active ${opt}` : ''}" data-set-role="${opt}" data-dev="${escapeHtml(d.id)}">${escapeHtml(ROLE_META[opt].short)}</button>`
                      )
                      .join('')}
                  </div>
                  <button type="button" class="pd-revoke-btn${isConfirming ? ' confirm' : ''}" data-revoke-id="${escapeHtml(d.id)}">
                    ${isConfirming ? '¿Confirmar?' : 'Revocar'}
                  </button>
                </div>
              </div>
            `;
          })
          .join('')
      : '<div class="pd-empty">No hay dispositivos vinculados todavía.</div>';

    const codeValid = this.generatedCode && this.generatedCode.expiresAt > Date.now();
    const activeProfile = this.store.getActiveProfile();
    const pcAddr = activeProfile ? resolveProfileAddress(activeProfile) : 'tu PC';
    const codeBoxHtml = codeValid
      ? `
        <div class="pd-code-box">
          <div class="pd-code-top">
            <div class="pd-code-info">
              <span class="pd-code-label">Código para <strong>${escapeHtml(ROLE_META[this.generatedCode!.role].label)}</strong> · válido 5 min</span>
              <span class="pd-code-digits">${escapeHtml(this.generatedCode!.code)}</span>
            </div>
            <button type="button" class="pd-copy-btn" id="pdCopyCodeBtn">Copiar</button>
          </div>
          <ol class="pd-code-steps">
            <li>Abre Artag Stream Deck en el <strong>otro celular o tablet</strong>.</li>
            <li>Entra a <strong>Mis PCs y Servidores</strong> y toca <strong>Vincular</strong> (dirección: <code>${escapeHtml(pcAddr)}</code>).</li>
            <li>Pega este código de 6 dígitos para conectarlo con ese rol.</li>
          </ol>
        </div>
      `
      : '';

    this.container.innerHTML = `
      <div class="pd-root">
        <div class="pd-section">
          <div class="pd-section-head">
            <span class="pd-section-title">Vincular nuevo dispositivo</span>
          </div>
          <div class="pd-role-picker">
            ${(['viewer', 'control', 'admin'] as DeviceRole[])
              .map(
                (r) => `
                  <button type="button" class="pd-role-option ${this.newCodeRole === r ? `selected ${r}` : ''}" data-pick-role="${r}">
                    <strong>${escapeHtml(ROLE_META[r].label)}</strong>
                    <span>${escapeHtml(ROLE_META[r].desc)}</span>
                  </button>
                `
              )
              .join('')}
          </div>
          <button type="button" class="modal-btn primary pd-gen-btn" id="genRolePairCodeBtn">
            Generar código de 6 dígitos
          </button>
          ${codeBoxHtml}
        </div>

        <div class="pd-section">
          <div class="pd-section-head">
            <span class="pd-section-title">Equipos vinculados</span>
            <span class="pd-count-pill">${devices.length}</span>
          </div>
          <div class="pd-list">${cardsHtml}</div>
        </div>
      </div>
    `;

    this.container.querySelectorAll<HTMLButtonElement>('[data-pick-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.newCodeRole = (btn.dataset.pickRole || 'control') as DeviceRole;
        this.render(baseUrl, token, devices);
      });
    });

    this.container
      .querySelector<HTMLButtonElement>('#genRolePairCodeBtn')
      ?.addEventListener('click', async () => {
        try {
          const res = await fetch(`${baseUrl}/api/pair/code`, {
            method: 'POST',
            headers: authHeaders(token),
            body: JSON.stringify({ role: this.newCodeRole }),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            code?: string;
            role?: DeviceRole;
            expiresAt?: number;
            error?: string;
          };
          if (!res.ok || !data.ok || !data.code) {
            this.store.showToast(data.error || 'No se pudo generar el código (requiere Admin)', true);
            return;
          }
          this.generatedCode = {
            code: data.code,
            role: data.role || this.newCodeRole,
            expiresAt: data.expiresAt || Date.now() + 300_000,
          };
          this.render(baseUrl, token, devices);
        } catch {
          this.store.showToast('Error al generar el código de emparejamiento', true);
        }
      });

    this.container.querySelector<HTMLButtonElement>('#pdCopyCodeBtn')?.addEventListener('click', () => {
      if (!this.generatedCode) return;
      if (navigator.clipboard) {
        void navigator.clipboard.writeText(this.generatedCode.code).catch(() => {});
      }
      this.store.showToast(`Código ${this.generatedCode.code} copiado`);
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-set-role]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.dev || '';
        const role = (btn.dataset.setRole || 'control') as DeviceRole;
        const current = devices.find((d) => d.id === id);
        if (!current || (current.role || 'control') === role) return;
        try {
          const res = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(id)}/role`, {
            method: 'POST',
            headers: authHeaders(token),
            body: JSON.stringify({ role }),
          });
          const data = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !data.ok) {
            this.store.showToast(data.error || 'No se pudo cambiar el rol', true);
            return;
          }
          current.role = role;
          this.store.showToast(`Rol de "${current.name}" actualizado a ${ROLE_META[role].label}`);
          this.render(baseUrl, token, devices);
        } catch {
          this.store.showToast('Error actualizando rol', true);
        }
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-rename-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.renameId || '';
        const currentName = btn.dataset.renameCur || '';
        const nextName = prompt('Nuevo nombre para este dispositivo (ej: Tablet Acer, Celular Chris):', currentName);
        if (!nextName || !nextName.trim() || nextName.trim() === currentName) return;
        try {
          const res = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(id)}/name`, {
            method: 'POST',
            headers: authHeaders(token),
            body: JSON.stringify({ name: nextName.trim() }),
          });
          const data = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !data.ok) {
            this.store.showToast(data.error || 'No se pudo renombrar', true);
            return;
          }
          const target = devices.find((d) => d.id === id);
          if (target) target.name = nextName.trim();
          this.store.showToast(`Renombrado a "${nextName.trim()}"`);
          this.render(baseUrl, token, devices);
        } catch {
          this.store.showToast('Error al renombrar dispositivo', true);
        }
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-revoke-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.revokeId || '';
        if (this.confirmRevokeId !== id) {
          this.confirmRevokeId = id;
          this.render(baseUrl, token, devices);
          return;
        }
        this.confirmRevokeId = null;
        try {
          const res = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: authHeaders(token),
          });
          if (!res.ok) {
            this.store.showToast('No se pudo revocar el dispositivo', true);
            return;
          }
          this.store.showToast('Dispositivo revocado y desconectado');
          void this.refresh();
        } catch {
          this.store.showToast('Error al revocar dispositivo', true);
        }
      });
    });
  }
}
