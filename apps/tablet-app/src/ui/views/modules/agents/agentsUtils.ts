import type {
  AgentHarnessStatus,
  AgentModelOption,
  AgentPendingRequest,
} from '@artag/contracts';
import { ICONS } from '../../../icons';

export type AgTab = 'all' | 'running' | 'pinned' | 'archived';

export const FALLBACK_ANTIGRAVITY_MODELS: AgentModelOption[] = [
  { id: 'helium_medium', label: 'Gemini Helium (Medium)' },
  { id: 'helium_high', label: 'Gemini Helium (High)' },
  { id: 'helium_low', label: 'Gemini Helium (Low)' },
  { id: 'neon_medium', label: 'Gemini Neon (Medium)' },
  { id: 'neon_high', label: 'Gemini Neon (High)' },
  { id: 'carbon_medium', label: 'Gemini Carbon (Medium)' },
  { id: 'carbon_high', label: 'Gemini Carbon (High)' },
  { id: 'orchestrator_neon', label: 'Orchestrator (Neon)' },
  { id: 'orchestrator_carbon', label: 'Orchestrator (Carbon)' },
  { id: 'flash', label: 'Flash' },
  { id: 'pro', label: 'Pro' },
  { id: 'flash_lite', label: 'Lite' },
];

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatMessageHtml(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br/>');
}

export function formatRelativeTime(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'ahora';
  if (diffMin < 60) return `${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export function harnessIcon(iconOrId: string): string {
  return (ICONS as Record<string, string>)[iconOrId] || ICONS.agents;
}

export function requestKindLabel(kind: AgentPendingRequest['kind']): string {
  switch (kind) {
    case 'command_approval':
      return 'Comando pendiente';
    case 'question':
      return 'Pregunta';
    case 'permission':
      return 'Permiso';
    case 'queued_message':
      return 'Mensaje en cola';
    default:
      return 'Solicitud';
  }
}

export function harnessStatus(h: AgentHarnessStatus): { label: string; cls: string } {
  if (!h.enabled) return { label: 'Desactivado', cls: 'warn' };
  if (h.runningCount > 0) return { label: `${h.runningCount} ejecutando...`, cls: 'live' };
  if (!h.connected) return { label: 'Offline', cls: 'warn' };
  return { label: 'Listo', cls: 'paused' };
}

export function modelsForHarness(harness: AgentHarnessStatus | null): AgentModelOption[] {
  if (!harness) return [];
  if (harness.models && harness.models.length > 0) return harness.models;
  if (harness.id === 'antigravity') return FALLBACK_ANTIGRAVITY_MODELS;
  const cfgModel = harness.config?.model;
  if (typeof cfgModel === 'string' && cfgModel) {
    return [{ id: cfgModel, label: cfgModel }];
  }
  return [];
}

export function getModelLabel(h: AgentHarnessStatus, value: string): string {
  if (!value) return '';
  const found = h.models?.find((m) => m.id === value);
  if (found) return found.label;
  if (h.id === 'antigravity') {
    const fallback = FALLBACK_ANTIGRAVITY_MODELS.find((m) => m.id === value);
    if (fallback) return fallback.label;
  }
  return value;
}
