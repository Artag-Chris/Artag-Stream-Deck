import type { AgentModelOption } from '@artag/contracts';
import { MAX_MODEL_OPTIONS, MAX_MODELS_FALLBACK } from './openCodeUtils.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

type ApiFn = <T>(pathname: string, init?: RequestInit, timeoutMs?: number) => Promise<T>;

export function modelOptionKey(providerID: string | undefined, modelId: string): string {
  return `${providerID || 'opencode'}::${modelId}`;
}

export async function fetchOpenCodeModels(
  api: ApiFn,
  dialect: 'cli' | 'rune' | null,
  selectedModel: string
): Promise<AgentModelOption[]> {
  let models: AgentModelOption[] = [];

  if (dialect === 'cli') {
    try {
      const providers = await api<{ providers?: Raw[] }>('/config/providers');
      const list = Array.isArray(providers?.providers) ? providers.providers : [];
      for (const provider of list) {
        const providerID = String(provider.id || '');
        const providerName = String(provider.name || providerID || 'Proveedor');
        const providerModels = provider.models;
        const entries: Raw[] = Array.isArray(providerModels)
          ? providerModels
          : providerModels && typeof providerModels === 'object'
            ? Object.entries(providerModels).map(([modelKey, m]) => ({
                ...(m && typeof m === 'object' ? (m as Raw) : {}),
                id: (m as Raw)?.id || modelKey,
              }))
            : [];
        for (const m of entries) {
          const modelId = String(m.modelID || m.id || '');
          if (!modelId) continue;
          const label = String(m.name || modelId);
          models.push({
            id: modelOptionKey(providerID, modelId),
            label: `${label} (${providerName})`,
            providerID,
            modelId,
          });
        }
      }
    } catch {
      models = [];
    }
  }

  if (models.length === 0) {
    try {
      const res = await api<{ data?: Raw[] }>('/api/model');
      const rawModels = Array.isArray(res?.data) ? res.data : [];
      const seen = new Set<string>();
      for (const m of rawModels) {
        if (!m || m.enabled === false || m.status === 'deprecated') continue;
        const modelId = String(m.modelID || m.id || '');
        if (!modelId) continue;
        const providerID = typeof m.providerID === 'string' ? m.providerID : undefined;
        const unique = modelOptionKey(providerID, modelId);
        if (seen.has(unique)) continue;
        seen.add(unique);
        const label = String(m.name || modelId);
        models.push({
          id: unique,
          label: providerID ? `${label} (${providerID})` : label,
          providerID,
          modelId,
        });
      }
    } catch {
      models = [];
    }
  }

  if (models.length > MAX_MODEL_OPTIONS) {
    const preferred = models.find((m) => m.id === selectedModel);
    const sorted = [...models].sort((a, b) => a.label.localeCompare(b.label));
    const trimmed = sorted.slice(0, MAX_MODELS_FALLBACK);
    if (preferred && !trimmed.some((m) => m.id === preferred.id)) {
      trimmed.unshift(preferred);
      trimmed.pop();
    }
    models = trimmed;
  }

  return models;
}

export async function fetchOpenCodeAgents(
  api: ApiFn,
  dialect: 'cli' | 'rune' | null = null
): Promise<string[]> {
  let res: { data?: Raw[] } | Raw[];
  try {
    res = await api<{ data?: Raw[] } | Raw[]>(dialect === 'cli' ? '/agent' : '/api/agent');
  } catch {
    res = await api<{ data?: Raw[] } | Raw[]>(dialect === 'cli' ? '/api/agent' : '/agent');
  }
  const rawList: Raw[] = Array.isArray(res)
    ? res
    : Array.isArray((res as { data?: Raw[] })?.data)
      ? (res as { data: Raw[] }).data
      : [];
  const agents: string[] = [];
  for (const a of rawList) {
    if (!a || a.hidden === true) continue;
    const id = typeof a.id === 'string' ? a.id : typeof a.name === 'string' ? a.name : '';
    if (id && !agents.includes(id)) agents.push(id);
  }
  return agents;
}
