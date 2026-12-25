import {
  buildHttpBaseUrl,
  resolveProfileAddress,
  type AppStore,
} from '../../application/AppStore';

type DeviceRole = 'admin' | 'control' | 'viewer';

interface PairedDeviceDto {
  id: string;
  name: string;
  role?: DeviceRole;
  createdAt: number;
  lastUsedAt?: number;
}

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

export class PairedDevicesPanel {
  private loading = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly store: AppStore
  ) {}

  async refresh(): Promise<void> {
    if (this.loading) return;
    const profile = this.store.getActiveProfile();
    if (!profile) {
      this.container.innerHTML = '<div class="obs-empty">Selecciona un PC activo primero.</div>';
      return;
    }
    this.loading = true;
    this.container.innerHTML = '<div class="obs-empty">Cargando dispositivos vinculados...</div>';
    const baseUrl = buildHttpBaseUrl(resolveProfileAddress(profile));
    try {
      const res = await fetch(`${baseUrl}/api/devices`, {
        headers: authHeaders(profile.token),
      });
      if (!res.ok) {
        const msg =
          res.status === 403
            ? 'Este dispositivo no tiene permisos de administrador.'
            : res.status === 401
              ? 'Vincula este dispositivo primero para gestionar roles.'
              : `Error HTTP ${res.status}`;
        this.container.innerHTML = `<div class="obs-empty">${escapeHtml(msg)}</div>`;
        return;
      }
      const data = (await res.json()) as { ok?: boolean; devices?: PairedDeviceDto[] };
      const devices = Array.isArray(data.devices) ? data.devices : [];
      this.render(baseUrl, profile.token, devices);
    } catch {
      this.container.innerHTML = '<div class="obs-empty">No se pudo contactar al PC.</div>';
    } finally {
      this.loading = false;
    }
  }

  private render(baseUrl: string, token: string | undefined, devices: PairedDeviceDto[]): void {
    const rowsHtml = devices.length
      ? devices
          .map((d) => {
            const role: DeviceRole =
              d.role === 'admin' || d.role === 'control' || d.role === 'viewer'
                ? d.role
                : 'control';
            return `
              <div class="pc-profile-row" data-dev-id="${escapeHtml(d.id)}" style="gap:0.5rem;align-items:center;">
                <div class="pc-profile-info" style="flex:1;min-width:0;">
                  <strong>${escapeHtml(d.name)}</strong>
                  <span style="font-size:0.72rem;opacity:0.7;">${escapeHtml(d.id.slice(0, 8))}</span>
                </div>
                <select class="modal-btn" data-role-select="${escapeHtml(d.id)}" style="padding:0.35rem 0.5rem;font-size:0.78rem;">
                  <option value="viewer"${role === 'viewer' ? ' selected' : ''}>Viewer</option>
                  <option value="control"${role === 'control' ? ' selected' : ''}>Control</option>
                  <option value="admin"${role === 'admin' ? ' selected' : ''}>Admin</option>
                </select>
                <button type="button" class="modal-btn" data-revoke-id="${escapeHtml(d.id)}" style="padding:0.35rem 0.6rem;font-size:0.78rem;">Revocar</button>
              </div>
            `;
          })
          .join('')
      : '<div class="obs-empty">No hay dispositivos vinculados todavía.</div>';

    this.container.innerHTML = `
      <div class="add-pc-row" style="margin-bottom:0.6rem;">
        <select class="modal-btn" id="newPairRoleSelect" style="flex:1;">
          <option value="control">Nuevo código: Control</option>
          <option value="viewer">Nuevo código: Viewer (solo lectura)</option>
          <option value="admin">Nuevo código: Admin</option>
        </select>
        <button type="button" class="modal-btn primary" id="genRolePairCodeBtn">Generar código</button>
      </div>
      <div id="newPairCodeResult" style="display:none;margin-bottom:0.6rem;font-size:0.85rem;padding:0.45rem 0.6rem;border-radius:8px;background:rgba(56,189,248,0.12);"></div>
      <div style="display:flex;flex-direction:column;gap:0.45rem;">${rowsHtml}</div>
    `;

    this.container
      .querySelector<HTMLButtonElement>('#genRolePairCodeBtn')
      ?.addEventListener('click', async () => {
        const roleSelect = this.container.querySelector<HTMLSelectElement>('#newPairRoleSelect');
        const out = this.container.querySelector<HTMLElement>('#newPairCodeResult');
        const role = (roleSelect?.value || 'control') as DeviceRole;
        try {
          const res = await fetch(`${baseUrl}/api/pair/code`, {
            method: 'POST',
            headers: authHeaders(token),
            body: JSON.stringify({ role }),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            code?: string;
            role?: string;
            error?: string;
          };
          if (!res.ok || !data.ok || !data.code) {
            this.store.showToast(data.error || 'No se pudo generar el código (requiere Admin)', true);
            return;
          }
          if (out) {
            out.style.display = 'block';
            out.innerHTML = `Código (<strong>${escapeHtml(data.role || role)}</strong>): <strong style="letter-spacing:0.15em;">${escapeHtml(data.code)}</strong> (válido 5 min)`;
          }
        } catch {
          this.store.showToast('Error al generar el código de emparejamiento', true);
        }
      });

    this.container.querySelectorAll<HTMLSelectElement>('[data-role-select]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const id = sel.dataset.roleSelect || '';
        const role = sel.value as DeviceRole;
        try {
          const res = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(id)}/role`, {
            method: 'POST',
            headers: authHeaders(token),
            body: JSON.stringify({ role }),
          });
          const data = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !data.ok) {
            this.store.showToast(data.error || 'No se pudo cambiar el rol', true);
            void this.refresh();
            return;
          }
          this.store.showToast(`Rol actualizado a ${role}`);
        } catch {
          this.store.showToast('Error actualizando rol', true);
          void this.refresh();
        }
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-revoke-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.revokeId || '';
        if (!confirm('¿Revocar este dispositivo y desconectarlo inmediatamente?')) return;
        try {
          const res = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: authHeaders(token),
          });
          if (!res.ok) {
            this.store.showToast('No se pudo revocar el dispositivo', true);
            return;
          }
          this.store.showToast('Dispositivo revocado');
          void this.refresh();
        } catch {
          this.store.showToast('Error al revocar dispositivo', true);
        }
      });
    });
  }
}
