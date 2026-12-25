import {
  AGENT_HARNESS_LABELS,
  INITIAL_AGENTS_STATE,
  type AgentConversation,
  type AgentHarnessConfigField,
  type AgentHarnessStatus,
  type AgentPendingRequest,
  type AgentsState,
} from '@artag/contracts';
import type { AgentHarnessPort } from '../../../domain/ports/out/AgentHarnessPort.js';
import type { HarnessConfigPort, HarnessConfigSnapshot } from '../../../domain/ports/out/HarnessConfigPort.js';
import type { AgentAnnotationsPort } from '../../../domain/ports/out/AgentAnnotationsPort.js';
import type { HarnessRuntime } from './harnessUtils.js';

export function safeConfigSnapshot(
  config: HarnessConfigPort,
  harnessId: string
): HarnessConfigSnapshot {
  try {
    const snap = config.get(harnessId);
    return {
      harnessId,
      values: { ...(snap.values || {}) },
      secretsSet: { ...(snap.secretsSet || {}) },
    };
  } catch {
    return { harnessId, values: {}, secretsSet: {} };
  }
}

export function resolvePollIntervalMs(
  config: HarnessConfigPort,
  harnessId: string
): number {
  const snap = safeConfigSnapshot(config, harnessId);
  const raw = snap.values.pollIntervalMs;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 2000;
  return Math.max(500, Math.min(60000, Math.round(n)));
}

export function buildConfigFields(
  config: HarnessConfigPort,
  adapter: AgentHarnessPort,
  runtime: HarnessRuntime,
  snapshot: HarnessConfigSnapshot
): AgentHarnessConfigField[] {
  let base: AgentHarnessConfigField[] = [];
  try {
    base = config.getFields(adapter.id) || [];
  } catch {
    base = [];
  }
  return base.map((field) => {
    const next: AgentHarnessConfigField = { ...field };
    if (field.options) next.options = field.options.map((o) => ({ ...o }));
    if (field.type === 'password') {
      next.hasValue = Boolean(snapshot.secretsSet[field.key]);
    }
    if (field.type === 'select') {
      if (field.key === 'model' && runtime.models.length > 0) {
        next.options = runtime.models.map((m) => ({ value: m.id, label: m.label }));
      } else if (field.key === 'agent' && runtime.agents.length > 0) {
        next.options = runtime.agents.map((a) => ({ value: a, label: a }));
      }
      const options = next.options ? [...next.options] : [];
      const current = snapshot.values[field.key];
      if (typeof current === 'string' && current && !options.some((o) => o.value === current)) {
        options.unshift({ value: current, label: `${current} (actual)` });
      }
      next.options = options;
    }
    return next;
  });
}

export function buildHarnessStatus(
  config: HarnessConfigPort,
  runtime: HarnessRuntime
): AgentHarnessStatus {
  const adapter = runtime.adapter;
  const snapshot = safeConfigSnapshot(config, adapter.id);
  const enabled = snapshot.values.enabled !== false;
  const available = enabled && runtime.available;
  const name = adapter.name || AGENT_HARNESS_LABELS[adapter.id] || adapter.id;

  let capabilities: string[] = [];
  try {
    capabilities = adapter.getCapabilities() || [];
  } catch {
    capabilities = [];
  }

  const runningCount = runtime.conversations.filter((c) => c.runState === 'running').length;
  const selectedModel = typeof snapshot.values.model === 'string' ? snapshot.values.model : '';
  const selectedAgent = typeof snapshot.values.agent === 'string' ? snapshot.values.agent : '';

  return {
    id: adapter.id,
    name,
    subtitle: adapter.subtitle || '',
    icon: adapter.icon || adapter.id,
    enabled,
    available,
    connected: available,
    mode: !enabled ? 'disabled' : runtime.mode || (available ? 'ready' : 'offline'),
    detail: !enabled
      ? 'Desactivado en configuración'
      : runtime.detail || (available ? `${name} conectado` : `${name} no detectado en este PC`),
    runningCount,
    conversationCount: runtime.conversations.length,
    capabilities: [...capabilities],
    config: { ...snapshot.values },
    secretsSet: { ...snapshot.secretsSet },
    fields: buildConfigFields(config, adapter, runtime, snapshot),
    models: runtime.models.map((m) => ({ ...m })),
    agents: [...runtime.agents],
    selectedModel,
    selectedAgent,
    updatedAt: runtime.updatedAt,
  };
}

export function buildAgentsState(
  runtimes: Map<string, HarnessRuntime>,
  activeHarnessId: string,
  config: HarnessConfigPort,
  notifications: AgentsState['notifications']
): { state: AgentsState; activeHarnessId: string } {
  let nextActiveId = activeHarnessId;
  if (!runtimes.has(nextActiveId)) {
    const first = runtimes.keys().next().value;
    if (typeof first === 'string') nextActiveId = first;
  }
  const active = runtimes.get(nextActiveId);
  const harnesses = Array.from(runtimes.values()).map((r) => buildHarnessStatus(config, r));
  const pendingRequests: AgentPendingRequest[] = [];
  for (const runtime of runtimes.values()) {
    for (const req of runtime.pendingRequests) {
      pendingRequests.push({ ...req, options: req.options.map((o) => ({ ...o })) });
    }
  }
  return {
    activeHarnessId: nextActiveId,
    state: {
      activeHarnessId: active?.adapter.id || INITIAL_AGENTS_STATE.activeHarnessId,
      harnesses,
      conversations: (active?.conversations || []).map((c) => ({ ...c, tags: [...c.tags] })),
      selectedConversationId: active?.selectedConversationId ?? null,
      selectedMessages: (active?.selectedMessages || []).map((m) => ({ ...m })),
      notifications: notifications.map((n) => ({ ...n })),
      pendingRequests,
      updatedAt: Date.now(),
    },
  };
}

export function computeStateSignature(state: AgentsState): string {
  const normalized = {
    activeHarnessId: state.activeHarnessId,
    harnesses: state.harnesses.map((h) => {
      const { updatedAt: _ignored, ...rest } = h;
      return rest;
    }),
    conversations: state.conversations,
    selectedConversationId: state.selectedConversationId,
    selectedMessages: state.selectedMessages,
    notifications: state.notifications,
    pendingRequests: state.pendingRequests,
  };
  try {
    return JSON.stringify(normalized);
  } catch {
    return `${Date.now()}_${Math.random()}`;
  }
}

export function mergeConversationAnnotations(
  annotations: AgentAnnotationsPort,
  harnessId: string,
  conv: AgentConversation
): AgentConversation {
  let local: { pinned?: boolean; starred?: boolean; archived?: boolean } | undefined;
  try {
    local = annotations.get(harnessId, conv.id);
  } catch {
    local = undefined;
  }
  if (!local) return conv;
  return {
    ...conv,
    pinned: local.pinned ?? conv.pinned,
    starred: local.starred ?? conv.starred,
    archived: local.archived ?? conv.archived,
  };
}

export function resetRuntimeOnDisable(runtime: HarnessRuntime): void {
  runtime.checked = true;
  runtime.available = false;
  runtime.mode = 'disabled';
  runtime.detail = 'Desactivado en configuración';
  runtime.updatedAt = Date.now();
  runtime.conversations = [];
  runtime.selectedConversationId = null;
  runtime.selectedMessages = [];
  runtime.selectedMessagesFor = null;
  runtime.pendingRequests = [];
  runtime.previousRunStates.clear();
  runtime.pendingOutcome.clear();
  runtime.optimisticRunningAt.clear();
}
