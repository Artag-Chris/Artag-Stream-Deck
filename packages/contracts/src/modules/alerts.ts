export type AlertSound = 'none' | 'chime' | 'double_beep' | 'soft_ping' | 'alert';

export type AlertsActionType =
  | 'refresh'
  | 'toggle_rule'
  | 'upsert_rule'
  | 'delete_rule'
  | 'test_rule'
  | 'set_quiet_hours'
  | 'clear_history'
  | 'emit_event';

export interface AlertRule {
  id: string;
  eventKey: string;
  name: string;
  enabled: boolean;
  pulseEnabled: boolean;
  color: string;
  durationMs: number;
  sound: AlertSound;
  cooldownSec: number;
  respectQuietHours: boolean;
  webhookUrl?: string;
}

export interface AlertQuietHours {
  enabled: boolean;
  start: string;
  end: string;
}

export interface AlertConfig {
  rules: AlertRule[];
  quietHours: AlertQuietHours;
}

export interface AlertHistoryEntry {
  id: string;
  ruleId: string;
  eventKey: string;
  label: string;
  color: string;
  sound: AlertSound;
  silencedByQuietHours: boolean;
  triggeredAt: number;
}

export interface AlertSoundCue {
  id: string;
  sound: Exclude<AlertSound, 'none'>;
  label: string;
  color: string;
  at: number;
}

export interface AlertsState {
  config: AlertConfig;
  history: AlertHistoryEntry[];
  lastSoundCue: AlertSoundCue | null;
  updatedAt: number;
}

export const ALERT_SOUND_LABELS: Record<AlertSound, string> = {
  none: 'Silencio',
  chime: 'Campana suave',
  soft_ping: 'Ping sutil',
  double_beep: 'Doble tono',
  alert: 'Alerta corta',
};

export const DEFAULT_ALERT_RULES: AlertRule[] = [
  {
    id: 'agents-done',
    eventKey: 'agents:done',
    name: 'Agente completado',
    enabled: true,
    pulseEnabled: true,
    color: '#22c55e',
    durationMs: 7000,
    sound: 'chime',
    cooldownSec: 5,
    respectQuietHours: true,
  },
  {
    id: 'agents-failed',
    eventKey: 'agents:failed',
    name: 'Agente con error',
    enabled: true,
    pulseEnabled: true,
    color: '#ef4444',
    durationMs: 8000,
    sound: 'double_beep',
    cooldownSec: 5,
    respectQuietHours: true,
  },
  {
    id: 'agents-pending',
    eventKey: 'agents:pending',
    name: 'Agente espera aprobación',
    enabled: true,
    pulseEnabled: true,
    color: '#eab308',
    durationMs: 10000,
    sound: 'soft_ping',
    cooldownSec: 8,
    respectQuietHours: true,
  },
  {
    id: 'cameras-motion',
    eventKey: 'cameras:motion',
    name: 'Movimiento en cámara',
    enabled: true,
    pulseEnabled: true,
    color: '#ef4444',
    durationMs: 9000,
    sound: 'alert',
    cooldownSec: 20,
    respectQuietHours: false,
  },
  {
    id: 'obs-live',
    eventKey: 'obs:live',
    name: 'OBS en vivo',
    enabled: true,
    pulseEnabled: true,
    color: '#ef4444',
    durationMs: 12000,
    sound: 'soft_ping',
    cooldownSec: 15,
    respectQuietHours: true,
  },
  {
    id: 'standby-battery-high',
    eventKey: 'standby:battery_high',
    name: 'Batería reloj ≥ 80% (desconectar)',
    enabled: true,
    pulseEnabled: true,
    color: '#f97316',
    durationMs: 10000,
    sound: 'soft_ping',
    cooldownSec: 300,
    respectQuietHours: true,
  },
  {
    id: 'standby-battery-low',
    eventKey: 'standby:battery_low',
    name: 'Batería reloj ≤ 20% (cargar)',
    enabled: true,
    pulseEnabled: true,
    color: '#06b6d4',
    durationMs: 10000,
    sound: 'double_beep',
    cooldownSec: 300,
    respectQuietHours: true,
  },
  {
    id: 'standby-overheat',
    eventKey: 'standby:overheat',
    name: 'Sobrecalentamiento reloj (≥ 42°C)',
    enabled: true,
    pulseEnabled: true,
    color: '#dc2626',
    durationMs: 12000,
    sound: 'alert',
    cooldownSec: 180,
    respectQuietHours: false,
  },
];

export const INITIAL_ALERT_CONFIG: AlertConfig = {
  rules: DEFAULT_ALERT_RULES.map((r) => ({ ...r })),
  quietHours: {
    enabled: true,
    start: '23:00',
    end: '07:00',
  },
};

export const INITIAL_ALERTS_STATE: AlertsState = {
  config: {
    rules: DEFAULT_ALERT_RULES.map((r) => ({ ...r })),
    quietHours: { ...INITIAL_ALERT_CONFIG.quietHours },
  },
  history: [],
  lastSoundCue: null,
  updatedAt: 0,
};
