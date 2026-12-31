import {
  ALERT_SOUND_LABELS,
  INITIAL_ALERTS_STATE,
  type AlertRule,
  type AlertSound,
  type AlertsState,
} from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { playAlertSound } from '../../../infrastructure/audio/alertSounds';
import { ICONS } from '../../icons';
import '../../styles/alerts.css';

function getAlertsState(store: AppStore): AlertsState {
  return (store.getState().moduleStates.alerts as AlertsState | undefined) ?? INITIAL_ALERTS_STATE;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class AlertsViewController {
  private root: HTMLElement | null = null;
  private lastSignature = '';

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.lastSignature = '';
    this.render(store);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    if (this.root.querySelector('input:focus, select:focus')) return;
    const state = getAlertsState(store);
    const sig = JSON.stringify([state.config, state.history[0]?.id, state.history.length]);
    if (sig === this.lastSignature) return;
    this.render(store);
  }

  unmount(): void {
    this.root = null;
    this.lastSignature = '';
  }

  private render(store: AppStore): void {
    if (!this.root) return;
    const state = getAlertsState(store);
    const { rules, quietHours } = state.config;
    this.lastSignature = JSON.stringify([state.config, state.history[0]?.id, state.history.length]);

    const soundOptions = (Object.keys(ALERT_SOUND_LABELS) as AlertSound[])
      .map((s) => `<option value="${s}">${ALERT_SOUND_LABELS[s]}</option>`)
      .join('');

    const rulesHtml = rules
      .map((r) => this.renderRuleCard(r))
      .join('');

    const historyHtml =
      state.history.length === 0
        ? '<p class="alerts-empty">Aún no se ha disparado ninguna regla.</p>'
        : state.history
            .slice(0, 12)
            .map((h) => {
              const hhmm = new Date(h.triggeredAt).toLocaleTimeString('es-CO', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              return `
                <div class="alerts-hist-item">
                  <span class="alerts-dot" style="background:${escapeHtml(h.color)};"></span>
                  <div class="alerts-hist-main">
                    <strong>${escapeHtml(h.label)}</strong>
                    <small>${escapeHtml(h.eventKey)} • ${hhmm}${h.silencedByQuietHours ? ' • silenciado' : ''}</small>
                  </div>
                </div>
              `;
            })
            .join('');

    this.root.innerHTML = `
      <div class="alerts-view">
        <div class="alerts-head">
          <div class="alerts-head-left">
            <button type="button" class="modal-btn" id="alertsBackBtn">${ICONS.back || ''} Inicio</button>
            <div>
              <h2 class="alerts-title">Alertas & Reglas</h2>
              <p class="alerts-sub">Si ocurre un evento → pulso RGB, sonido corto o webhook local (enchufe 20–80%)</p>
            </div>
          </div>
          <button type="button" class="modal-btn" id="alertsClearHistBtn">Limpiar historial</button>
        </div>

        <div class="alerts-top-grid">
          <div class="alerts-card">
            <h3>Horario silencioso</h3>
            <label class="alerts-toggle">
              <span>Silenciar sonidos (solo pulso visual suave)</span>
              <input type="checkbox" id="alertsQhEnabled" ${quietHours.enabled ? 'checked' : ''} />
            </label>
            <div class="alerts-inline-row">
              <label>Inicio <input type="time" id="alertsQhStart" value="${quietHours.start}" /></label>
              <label>Fin <input type="time" id="alertsQhEnd" value="${quietHours.end}" /></label>
              <button type="button" class="modal-btn primary" id="alertsQhSaveBtn">Guardar</button>
            </div>
          </div>

          <form class="alerts-card" id="alertsNewForm">
            <h3>Nueva regla rápida</h3>
            <div class="alerts-inline-row">
              <input type="text" id="alertsNewKey" placeholder="Evento (ej: steam:opened)" required />
              <input type="text" id="alertsNewName" placeholder="Nombre visible" required />
            </div>
            <div class="alerts-inline-row">
              <input type="color" id="alertsNewColor" value="#22c55e" title="Color RGB" />
              <select id="alertsNewSound">${soundOptions}</select>
              <input type="url" id="alertsNewWebhook" placeholder="Webhook LAN opcional (ej: http://192.168.80.27:8123/...)" />
              <button type="submit" class="modal-btn primary">Agregar</button>
            </div>
          </form>
        </div>

        <div class="alerts-rules-grid">
          ${rulesHtml}
        </div>

        <div class="alerts-card">
          <h3>Últimos disparos</h3>
          <div class="alerts-hist-list">${historyHtml}</div>
        </div>
      </div>
    `;

    this.bindEvents(store);
  }

  private renderRuleCard(rule: AlertRule): string {
    const soundOpts = (Object.keys(ALERT_SOUND_LABELS) as AlertSound[])
      .map(
        (s) =>
          `<option value="${s}"${rule.sound === s ? ' selected' : ''}>${ALERT_SOUND_LABELS[s]}</option>`
      )
      .join('');

    return `
      <div class="alerts-rule-card${rule.enabled ? '' : ' is-off'}" data-rule-id="${escapeHtml(rule.id)}">
        <div class="alerts-rule-top">
          <div class="alerts-rule-title">
            <span class="alerts-dot" style="background:${escapeHtml(rule.color)};"></span>
            <div>
              <strong>${escapeHtml(rule.name)}</strong>
              <small>${escapeHtml(rule.eventKey)}</small>
            </div>
          </div>
          <label class="alerts-switch">
            <input type="checkbox" data-toggle-rule="${escapeHtml(rule.id)}" ${rule.enabled ? 'checked' : ''} />
            <span>${rule.enabled ? 'ON' : 'OFF'}</span>
          </label>
        </div>

        <div class="alerts-rule-controls">
          <input type="color" data-color-rule="${escapeHtml(rule.id)}" value="${escapeHtml(rule.color)}" title="Color RGB" />
          <select data-sound-rule="${escapeHtml(rule.id)}" title="Sonido">${soundOpts}</select>
          <button type="button" class="modal-btn" data-test-rule="${escapeHtml(rule.id)}">Probar</button>
          <button type="button" class="modal-btn alerts-del-btn" data-del-rule="${escapeHtml(rule.id)}" title="Eliminar regla">✕</button>
        </div>
        ${rule.webhookUrl ? `<div class="alerts-webhook-badge">Webhook: ${escapeHtml(rule.webhookUrl)}</div>` : ''}
      </div>
    `;
  }

  private bindEvents(store: AppStore): void {
    if (!this.root) return;

    this.root.querySelector('#alertsBackBtn')?.addEventListener('click', () => store.goHome());
    this.root.querySelector('#alertsClearHistBtn')?.addEventListener('click', () => {
      void store.triggerAction('alerts', 'clear_history');
    });

    this.root.querySelector('#alertsQhSaveBtn')?.addEventListener('click', () => {
      const enabled = Boolean((this.root?.querySelector('#alertsQhEnabled') as HTMLInputElement)?.checked);
      const start = (this.root?.querySelector('#alertsQhStart') as HTMLInputElement)?.value || '23:00';
      const end = (this.root?.querySelector('#alertsQhEnd') as HTMLInputElement)?.value || '07:00';
      void store.triggerAction('alerts', 'set_quiet_hours', { enabled, start, end });
    });

    this.root.querySelector('#alertsNewForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const eventKey = (this.root?.querySelector('#alertsNewKey') as HTMLInputElement)?.value.trim() || '';
      const name = (this.root?.querySelector('#alertsNewName') as HTMLInputElement)?.value.trim() || '';
      const color = (this.root?.querySelector('#alertsNewColor') as HTMLInputElement)?.value || '#22c55e';
      const sound = (this.root?.querySelector('#alertsNewSound') as HTMLSelectElement)?.value || 'chime';
      const webhookUrl = (this.root?.querySelector('#alertsNewWebhook') as HTMLInputElement)?.value.trim() || '';
      void store.triggerAction('alerts', 'upsert_rule', {
        eventKey,
        name,
        color,
        sound,
        webhookUrl: webhookUrl || undefined,
        pulseEnabled: true,
        cooldownSec: 10,
      });
    });

    this.root.querySelectorAll<HTMLInputElement>('[data-toggle-rule]').forEach((el) => {
      el.addEventListener('change', () => {
        void store.triggerAction('alerts', 'toggle_rule', {
          id: el.dataset.toggleRule,
          enabled: el.checked,
        });
      });
    });

    this.root.querySelectorAll<HTMLInputElement>('[data-color-rule]').forEach((el) => {
      el.addEventListener('change', () => {
        void store.triggerAction('alerts', 'upsert_rule', {
          id: el.dataset.colorRule,
          color: el.value,
        });
      });
    });

    this.root.querySelectorAll<HTMLSelectElement>('[data-sound-rule]').forEach((el) => {
      el.addEventListener('change', () => {
        void store.triggerAction('alerts', 'upsert_rule', {
          id: el.dataset.soundRule,
          sound: el.value,
        });
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-test-rule]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.testRule || '';
        const rule = getAlertsState(store).config.rules.find((r) => r.id === id);
        if (rule) playAlertSound(rule.sound);
        void store.triggerAction('alerts', 'test_rule', { id });
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-del-rule]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void store.triggerAction('alerts', 'delete_rule', { id: btn.dataset.delRule });
      });
    });
  }
}
