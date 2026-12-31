import crypto from 'crypto';
import {
  DEFAULT_ALERT_RULES,
  INITIAL_ALERT_CONFIG,
  INITIAL_ALERTS_STATE,
  type ActionResult,
  type AlertConfig,
  type AlertHistoryEntry,
  type AlertQuietHours,
  type AlertRule,
  type AlertsActionType,
  type AlertSound,
  type AlertsState,
  type ModuleDescriptor,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { AlertsStorePort } from '../../../domain/ports/out/AlertsStorePort.js';

const VALID_SOUNDS = new Set<AlertSound>(['none', 'chime', 'double_beep', 'soft_ping', 'alert']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const EVENT_KEY_RE = /^[a-z0-9_-]{2,32}:[a-z0-9_.-]{2,48}$/i;
const MAX_HISTORY = 40;

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function isWithinQuietHours(qh: AlertQuietHours, now = new Date()): boolean {
  if (!qh.enabled) return false;
  const toMin = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const start = toMin(qh.start);
  const end = toMin(qh.end);
  if (start <= end) return cur >= start && cur < end;
  return cur >= start || cur < end;
}

function sanitizeLocalWebhook(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    const h = u.hostname.toLowerCase();
    const isPrivate =
      h === '127.0.0.1' ||
      h === 'localhost' ||
      h.startsWith('192.168.') ||
      h.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h);
    return isPrivate ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

export interface AlertsModuleHooks {
  onPulse?: (payload: { color: string; label: string; durationMs: number }) => void;
  onWebhook?: (url: string, body: Record<string, unknown>) => void;
  now?: () => Date;
}

export class AlertsModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'alerts',
    name: 'Alertas & Reglas',
    subtitle: 'Colores RGB, sonidos y webhooks por evento',
    icon: 'bell',
    accentColor: '#f43f5e',
    category: 'system',
    capabilities: [
      'refresh',
      'toggle_rule',
      'upsert_rule',
      'delete_rule',
      'test_rule',
      'set_quiet_hours',
      'clear_history',
      'emit_event',
    ],
    available: true,
  };

  private state: AlertsState;
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly lastFiredByRule = new Map<string, number>();

  constructor(
    private readonly store: AlertsStorePort,
    private readonly hooks: AlertsModuleHooks = {}
  ) {
    const loaded = store.load();
    const rules =
      Array.isArray(loaded?.rules) && loaded.rules.length > 0
        ? loaded.rules.map((r) => this.normalizeRule(r)).filter((r): r is AlertRule => Boolean(r))
        : DEFAULT_ALERT_RULES.map((r) => ({ ...r }));
    const quietHours: AlertQuietHours = {
      enabled:
        typeof loaded?.quietHours?.enabled === 'boolean'
          ? loaded.quietHours.enabled
          : INITIAL_ALERT_CONFIG.quietHours.enabled,
      start:
        typeof loaded?.quietHours?.start === 'string' && HHMM_RE.test(loaded.quietHours.start)
          ? loaded.quietHours.start
          : INITIAL_ALERT_CONFIG.quietHours.start,
      end:
        typeof loaded?.quietHours?.end === 'string' && HHMM_RE.test(loaded.quietHours.end)
          ? loaded.quietHours.end
          : INITIAL_ALERT_CONFIG.quietHours.end,
    };

    this.state = {
      ...INITIAL_ALERTS_STATE,
      config: {
        rules: rules.length > 0 ? rules : DEFAULT_ALERT_RULES.map((r) => ({ ...r })),
        quietHours,
      },
      updatedAt: Date.now(),
    };
  }

  getState(): AlertsState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patchState(partial: Partial<AlertsState>): void {
    this.state = { ...this.state, ...partial, updatedAt: Date.now() };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private saveConfig(config: AlertConfig): void {
    this.store.save(config);
    this.patchState({ config });
  }

  private normalizeRule(raw: Partial<AlertRule>): AlertRule | null {
    const eventKey = String(raw.eventKey || '').trim().toLowerCase();
    if (!EVENT_KEY_RE.test(eventKey)) return null;
    const id =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 64)
        : `rule-${crypto.randomUUID().slice(0, 8)}`;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 64) : eventKey;
    const color =
      typeof raw.color === 'string' && HEX_COLOR_RE.test(raw.color.trim())
        ? raw.color.trim()
        : '#22c55e';
    const sound = VALID_SOUNDS.has(raw.sound as AlertSound) ? (raw.sound as AlertSound) : 'chime';
    const webhookUrl = sanitizeLocalWebhook(raw.webhookUrl);

    return {
      id,
      eventKey,
      name,
      enabled: raw.enabled !== false,
      pulseEnabled: raw.pulseEnabled !== false,
      color,
      durationMs: clampNum(raw.durationMs, 1500, 60000, 7000),
      sound,
      cooldownSec: clampNum(raw.cooldownSec, 0, 3600, 10),
      respectQuietHours: raw.respectQuietHours !== false,
      ...(webhookUrl ? { webhookUrl } : {}),
    };
  }

  async onOpen(): Promise<ActionResult> {
    this.patchState({ updatedAt: Date.now() });
    return { ok: true, message: 'Alertas listas' };
  }

  emitEvent(eventKey: string, label?: string, bypassCooldown = false): number {
    const normalizedKey = String(eventKey || '').trim().toLowerCase();
    if (!EVENT_KEY_RE.test(normalizedKey)) return 0;

    const nowDate = this.hooks.now ? this.hooks.now() : new Date();
    const nowMs = nowDate.getTime();
    const inQuiet = isWithinQuietHours(this.state.config.quietHours, nowDate);
    const matching = this.state.config.rules.filter(
      (r) => r.enabled && r.eventKey.toLowerCase() === normalizedKey
    );

    let fired = 0;
    let nextSoundCue = this.state.lastSoundCue;
    const newEntries: AlertHistoryEntry[] = [];

    for (const rule of matching) {
      const lastFired = this.lastFiredByRule.get(rule.id) || 0;
      if (!bypassCooldown && rule.cooldownSec > 0 && nowMs - lastFired < rule.cooldownSec * 1000) {
        continue;
      }
      this.lastFiredByRule.set(rule.id, nowMs);
      fired += 1;

      const entryLabel = (label && label.trim() ? label.trim() : rule.name).slice(0, 60);
      const silenced = rule.respectQuietHours && inQuiet;

      if (rule.pulseEnabled) {
        this.hooks.onPulse?.({
          color: rule.color,
          label: entryLabel,
          durationMs: rule.durationMs,
        });
      }

      if (rule.sound !== 'none' && !silenced) {
        nextSoundCue = {
          id: crypto.randomUUID(),
          sound: rule.sound,
          label: entryLabel,
          color: rule.color,
          at: nowMs,
        };
      }

      if (rule.webhookUrl) {
        this.hooks.onWebhook?.(rule.webhookUrl, {
          eventKey: rule.eventKey,
          ruleId: rule.id,
          label: entryLabel,
          color: rule.color,
          triggeredAt: nowMs,
        });
      }

      newEntries.push({
        id: crypto.randomUUID(),
        ruleId: rule.id,
        eventKey: rule.eventKey,
        label: entryLabel,
        color: rule.color,
        sound: rule.sound,
        silencedByQuietHours: silenced,
        triggeredAt: nowMs,
      });
    }

    if (fired > 0) {
      this.patchState({
        history: [...newEntries, ...this.state.history].slice(0, MAX_HISTORY),
        lastSoundCue: nextSoundCue,
      });
    }
    return fired;
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const act = action as AlertsActionType;
    const cur = this.state.config;

    switch (act) {
      case 'refresh':
        this.patchState({ updatedAt: Date.now() });
        return { ok: true };

      case 'toggle_rule': {
        const id = String(payload.id || '').trim();
        const rule = cur.rules.find((r) => r.id === id);
        if (!rule) return { ok: false, error: 'Regla no encontrada' };
        const enabled = typeof payload.enabled === 'boolean' ? payload.enabled : !rule.enabled;
        const rules = cur.rules.map((r) => (r.id === id ? { ...r, enabled } : r));
        this.saveConfig({ ...cur, rules });
        return { ok: true, message: enabled ? `Regla activada: ${rule.name}` : `Regla pausada: ${rule.name}` };
      }

      case 'upsert_rule': {
        const existingId = typeof payload.id === 'string' ? payload.id.trim() : '';
        const existing = existingId ? cur.rules.find((r) => r.id === existingId) : undefined;
        const normalized = this.normalizeRule({
          ...(existing || {}),
          ...(payload as Partial<AlertRule>),
          id: existing?.id || existingId || undefined,
        });
        if (!normalized) {
          return { ok: false, error: 'Evento inválido (usa formato modulo:evento, ej: agents:done)' };
        }
        if (payload.webhookUrl && !normalized.webhookUrl) {
          return { ok: false, error: 'Webhook debe ser una URL http(s) local o de red privada' };
        }
        const rules = existing
          ? cur.rules.map((r) => (r.id === existing.id ? normalized : r))
          : [...cur.rules, normalized];
        this.saveConfig({ ...cur, rules });
        return { ok: true, message: `Regla guardada: ${normalized.name}`, data: normalized };
      }

      case 'delete_rule': {
        const id = String(payload.id || '').trim();
        const exists = cur.rules.some((r) => r.id === id);
        if (!exists) return { ok: false, error: 'Regla no encontrada' };
        const rules = cur.rules.filter((r) => r.id !== id);
        this.saveConfig({ ...cur, rules });
        return { ok: true, message: 'Regla eliminada' };
      }

      case 'test_rule': {
        const id = String(payload.id || '').trim();
        const rule = cur.rules.find((r) => r.id === id);
        if (!rule) return { ok: false, error: 'Regla no encontrada' };
        const fired = this.emitEvent(rule.eventKey, `Prueba: ${rule.name}`, true);
        if (fired === 0) {
          // Allow testing even if paused
          const nowMs = Date.now();
          if (rule.pulseEnabled) {
            this.hooks.onPulse?.({
              color: rule.color,
              label: `Prueba: ${rule.name}`,
              durationMs: rule.durationMs,
            });
          }
          this.patchState({
            lastSoundCue:
              rule.sound !== 'none'
                ? {
                    id: crypto.randomUUID(),
                    sound: rule.sound,
                    label: `Prueba: ${rule.name}`,
                    color: rule.color,
                    at: nowMs,
                  }
                : this.state.lastSoundCue,
          });
        }
        return { ok: true, message: `Prueba enviada: ${rule.name}` };
      }

      case 'set_quiet_hours': {
        const quietHours: AlertQuietHours = {
          enabled: typeof payload.enabled === 'boolean' ? payload.enabled : cur.quietHours.enabled,
          start:
            typeof payload.start === 'string' && HHMM_RE.test(payload.start)
              ? payload.start
              : cur.quietHours.start,
          end:
            typeof payload.end === 'string' && HHMM_RE.test(payload.end)
              ? payload.end
              : cur.quietHours.end,
        };
        this.saveConfig({ ...cur, quietHours });
        return { ok: true, message: 'Horario silencioso actualizado' };
      }

      case 'clear_history':
        this.patchState({ history: [] });
        return { ok: true, message: 'Historial limpiado' };

      case 'emit_event': {
        const eventKey = String(payload.eventKey || '').trim();
        const label = typeof payload.label === 'string' ? payload.label : undefined;
        const fired = this.emitEvent(eventKey, label);
        return { ok: true, data: { fired } };
      }

      default:
        return { ok: false, error: `Acción desconocida en alerts: ${action}` };
    }
  }
}
