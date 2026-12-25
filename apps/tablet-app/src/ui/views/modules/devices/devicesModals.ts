import type { HostDevice, PeripheralCategory, PeripheralDevice } from '@artag/contracts';
import { ICONS } from '../../../icons';
import { categoryLabel, escapeHtml, hasDeviceOnHost, hostKindIcon } from './devicesUtils';

const CATEGORY_OPTIONS: PeripheralCategory[] = [
  'audio',
  'gamepad',
  'mouse',
  'keyboard',
  'watch',
  'display',
  'storage',
  'phone',
  'other',
];

export function renderThresholdsPanel(low: number, critical: number): string {
  return `
    <section class="dev-settings-card" id="devSettingsCard">
      <div class="dev-inspect-head">
        <div>
          <h3>Alertas de batería</h3>
          <p class="dev-muted">Configura cuándo avisar batería baja o crítica</p>
        </div>
        <button type="button" class="dev-icon-btn" id="devCloseSettingsBtn" aria-label="Cerrar">${ICONS.close}</button>
      </div>
      <div class="dev-thresholds-grid">
        <label class="dev-threshold-field">
          <span>Batería baja (%)</span>
          <input type="number" id="devLowThresholdInput" min="5" max="50" value="${low}" />
        </label>
        <label class="dev-threshold-field">
          <span>Batería crítica (%)</span>
          <input type="number" id="devCriticalThresholdInput" min="2" max="49" value="${critical}" />
        </label>
      </div>
      <div class="dev-settings-actions">
        <button type="button" class="dev-connect-btn" id="devSaveThresholdsBtn">Guardar umbrales</button>
      </div>
    </section>
  `;
}

export function renderPickerModal(params: {
  deviceName: string;
  sourceHostName: string;
  srcDev?: PeripheralDevice;
  targets: HostDevice[];
}): string {
  const { deviceName, sourceHostName, srcDev, targets } = params;
  return `
    <div class="dev-picker-backdrop" id="devPickerBackdrop">
      <div class="dev-picker-sheet" role="dialog" aria-modal="true">
        <div class="dev-picker-head">
          <div>
            <h3>Pasar ${escapeHtml(deviceName)}</h3>
            <p class="dev-muted">Desde ${escapeHtml(sourceHostName)} — elige el equipo destino</p>
          </div>
          <button type="button" class="dev-icon-btn" id="devClosePickerBtn" aria-label="Cerrar">${ICONS.close}</button>
        </div>
        <div class="dev-picker-list">
          ${targets
            .map((t) => {
              const paired = srcDev ? hasDeviceOnHost(t, srcDev) : true;
              const statusNote = !t.online
                ? 'Offline'
                : !paired
                  ? 'No figura emparejado'
                  : 'Listo';
              return `
                <button type="button" class="dev-picker-option ${!t.online ? 'is-offline' : ''}" data-pick-host="${escapeHtml(t.id)}" data-pick-name="${escapeHtml(t.name)}">
                  <span class="dev-picker-icon">${hostKindIcon(t.kind)}</span>
                  <span class="dev-picker-meta">
                    <strong>${escapeHtml(t.name)}</strong>
                    <span class="dev-muted">${t.kind === 'pc' ? 'PC' : t.kind === 'tablet' ? 'Tablet' : t.kind === 'phone' ? 'Celular' : 'Equipo'}${t.batteryPercent !== null ? ` • ${t.charging ? '⚡ ' : ''}${t.batteryPercent}%` : ''} • ${statusNote}</span>
                  </span>
                  <span class="dev-online-pill ${t.online ? 'on' : 'off'}">${t.online ? 'Online' : 'Offline'}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    </div>
  `;
}

export function renderEditDeviceModal(host: HostDevice, dev: PeripheralDevice): string {
  const original = dev.originalName || dev.name;
  const hasOverride = Boolean(dev.alias || dev.protected);
  return `
    <div class="dev-picker-backdrop" id="devEditBackdrop">
      <div class="dev-picker-sheet" role="dialog" aria-modal="true">
        <div class="dev-picker-head">
          <div>
            <h3>Editar dispositivo</h3>
            <p class="dev-muted">${escapeHtml(original)} • ${escapeHtml(host.name)}</p>
          </div>
          <button type="button" class="dev-icon-btn" id="devCloseEditBtn" aria-label="Cerrar">${ICONS.close}</button>
        </div>
        <div class="dev-edit-form">
          <label class="dev-edit-field">
            <span>Alias visible</span>
            <input type="text" id="devEditAliasInput" maxlength="64" placeholder="${escapeHtml(original)}" value="${escapeHtml(dev.alias || '')}" />
          </label>
          <label class="dev-edit-field">
            <span>Categoría</span>
            <select id="devEditCategorySelect">
              ${CATEGORY_OPTIONS.map(
                (cat) =>
                  `<option value="${cat}" ${dev.category === cat ? 'selected' : ''}>${categoryLabel(cat)}</option>`
              ).join('')}
            </select>
          </label>
          <label class="dev-check-row">
            <input type="checkbox" id="devEditProtectedCheck" ${dev.protected ? 'checked' : ''} />
            <span>Proteger (ocultar botones de desconectar y pasar)</span>
          </label>
        </div>
        <div class="dev-edit-actions">
          ${
            hasOverride
              ? `<button type="button" class="dev-mini-btn" id="devResetEditBtn">Restaurar</button>`
              : `<span></span>`
          }
          <button type="button" class="dev-connect-btn" id="devSaveEditBtn">Guardar</button>
        </div>
      </div>
    </div>
  `;
}
