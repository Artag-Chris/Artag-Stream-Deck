import type {
  DeviceProfile,
  DeviceProfileRule,
  HostDevice,
  PeripheralDevice,
} from '@artag/contracts';
import type { AppStore } from '../../../../application/AppStore';
import { ICONS } from '../../../icons';
import { runRealHandoff, type HandoffBannerState } from './devicesHandoff';
import { canOfferHandoff, categoryIcon, escapeHtml } from './devicesUtils';

function collectTransferableDevices(hosts: HostDevice[]): Array<{
  deviceKey: string;
  deviceName: string;
  address?: string;
  category: PeripheralDevice['category'];
}> {
  const seen = new Map<
    string,
    {
      deviceKey: string;
      deviceName: string;
      address?: string;
      category: PeripheralDevice['category'];
    }
  >();
  for (const host of hosts) {
    for (const dev of host.peripherals) {
      if (!canOfferHandoff(dev)) continue;
      const addr = dev.address?.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
      const key = addr ? `mac:${addr}` : `id:${host.id}:${dev.id}`;
      if (!seen.has(key)) {
        seen.set(key, {
          deviceKey: key,
          deviceName: dev.name,
          address: addr,
          category: dev.category,
        });
      }
    }
  }
  return Array.from(seen.values());
}

export function renderProfilesBar(profiles: DeviceProfile[], hosts: HostDevice[]): string {
  if (!hosts.length) return '';
  return `
    <div class="dev-profiles-bar" aria-label="Perfiles rápidos">
      ${profiles
        .map(
          (p) => `
          <div class="dev-profile-chip-wrap">
            <button type="button" class="dev-profile-chip" data-run-profile="${escapeHtml(p.id)}" title="Ejecutar ${escapeHtml(p.name)}">
              <span class="dev-profile-chip-icon">${ICONS.macros}</span>
              <span>${escapeHtml(p.name)}</span>
              <small>${p.rules.length}</small>
            </button>
            <button type="button" class="dev-profile-del" data-del-profile="${escapeHtml(p.id)}" aria-label="Eliminar perfil ${escapeHtml(p.name)}">${ICONS.close}</button>
          </div>
        `
        )
        .join('')}
      <button type="button" class="dev-profile-add" id="devAddProfileBtn">
        <span>+ Perfil</span>
      </button>
    </div>
  `;
}

export function renderCreateProfileModal(hosts: HostDevice[]): string {
  const transferable = collectTransferableDevices(hosts);
  return `
    <div class="dev-picker-backdrop" id="devProfileBackdrop">
      <div class="dev-picker-sheet" role="dialog" aria-modal="true">
        <div class="dev-picker-head">
          <div>
            <h3>Nuevo perfil rápido</h3>
            <p class="dev-muted">Mueve varios periféricos a un equipo con un toque</p>
          </div>
          <button type="button" class="dev-icon-btn" id="devCloseProfileBtn" aria-label="Cerrar">${ICONS.close}</button>
        </div>
        <div class="dev-edit-form">
          <label class="dev-edit-field">
            <span>Nombre del perfil</span>
            <input type="text" id="devProfileNameInput" maxlength="48" placeholder="Ej. Modo Juego PC" />
          </label>
          <label class="dev-edit-field">
            <span>Equipo destino</span>
            <select id="devProfileTargetSelect">
              ${hosts
                .map(
                  (h) =>
                    `<option value="${escapeHtml(h.id)}">${escapeHtml(h.name)}</option>`
                )
                .join('')}
            </select>
          </label>
          <div class="dev-profile-devices-list">
            ${
              transferable.length
                ? transferable
                    .map(
                      (d, idx) => `
                      <label class="dev-check-row dev-profile-dev-opt">
                        <input type="checkbox" data-prof-dev="${idx}" data-prof-key="${escapeHtml(d.deviceKey)}" data-prof-name="${escapeHtml(d.deviceName)}" data-prof-addr="${escapeHtml(d.address || '')}" />
                        <span class="dev-cat-icon">${categoryIcon(d.category)}</span>
                        <span>${escapeHtml(d.deviceName)}</span>
                      </label>
                    `
                    )
                    .join('')
                : `<p class="dev-muted">No hay periféricos Bluetooth transferibles detectados aún.</p>`
            }
          </div>
        </div>
        <div class="dev-edit-actions">
          <span></span>
          <button type="button" class="dev-connect-btn" id="devSaveProfileBtn">Guardar perfil</button>
        </div>
      </div>
    </div>
  `;
}

export function buildProfileRulesFromModal(mount: HTMLElement): DeviceProfileRule[] {
  const targetHostId =
    mount.querySelector<HTMLSelectElement>('#devProfileTargetSelect')?.value || '';
  if (!targetHostId) return [];
  const rules: DeviceProfileRule[] = [];
  mount.querySelectorAll<HTMLInputElement>('[data-prof-dev]:checked').forEach((input) => {
    const deviceKey = input.dataset.profKey || '';
    const deviceName = input.dataset.profName || '';
    const address = input.dataset.profAddr || undefined;
    if (deviceKey && deviceName) {
      rules.push({ deviceKey, deviceName, address, targetHostId });
    }
  });
  return rules;
}

export async function runDeviceProfile(params: {
  store: AppStore;
  profile: DeviceProfile;
  setBanner: (banner: HandoffBannerState) => void;
}): Promise<void> {
  const { store, profile, setBanner } = params;
  const state = store.getDevicesState();
  let moved = 0;
  let skipped = 0;

  for (const rule of profile.rules) {
    const targetHost = state.hosts.find((h) => h.id === rule.targetHostId);
    if (!targetHost) {
      skipped++;
      continue;
    }
    const cleanAddr = rule.address?.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
    const ruleName = rule.deviceName.trim().toLowerCase();

    let sourceHost: HostDevice | undefined;
    let sourceDev: PeripheralDevice | undefined;
    for (const h of state.hosts) {
      const match = h.peripherals.find(
        (p) =>
          p.connected &&
          ((cleanAddr && p.address?.toUpperCase() === cleanAddr) ||
            p.name.trim().toLowerCase() === ruleName ||
            (p.originalName && p.originalName.trim().toLowerCase() === ruleName))
      );
      if (match) {
        sourceHost = h;
        sourceDev = match;
        break;
      }
    }

    if (!sourceHost || !sourceDev || sourceHost.id === targetHost.id) {
      skipped++;
      continue;
    }

    await runRealHandoff({
      store,
      sourceHostId: sourceHost.id,
      targetHostId: targetHost.id,
      deviceId: sourceDev.id,
      deviceName: sourceDev.name,
      fromName: sourceHost.name,
      toName: targetHost.name,
      setBanner,
    });
    moved++;
  }

  setBanner({
    deviceName: profile.name,
    fromName: 'Perfil',
    toName: moved > 0 ? `${moved} movido${moved === 1 ? '' : 's'}` : 'Sin cambios',
    status:
      moved > 0
        ? `Perfil aplicado: ${moved} transferido${moved === 1 ? '' : 's'}, ${skipped} omitido${skipped === 1 ? '' : 's'}.`
        : 'Los periféricos ya estaban en su destino o desconectados.',
    tone: moved > 0 ? 'ok' : 'info',
  });
}
