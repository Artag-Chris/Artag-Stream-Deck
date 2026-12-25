import {
  AGENT_HARNESS_LABELS,
  type AgentCompletionNotification,
  type AgentConversation,
  type AgentPendingRequest,
} from '@artag/contracts';
import {
  MAX_DISMISSED_IDS,
  MAX_NOTIFICATIONS,
  MAX_PENDING_REQUESTS_PER_HARNESS,
  OPTIMISTIC_RUNNING_WINDOW_MS,
  type HarnessRuntime,
} from './harnessUtils.js';

export function collectCompletionNotifications(
  runtime: HarnessRuntime,
  conversations: AgentConversation[],
  now: number,
  nextSeq: () => number
): AgentCompletionNotification[] {
  const adapter = runtime.adapter;
  const seenIds = new Set<string>();
  const notifications: AgentCompletionNotification[] = [];

  for (const conv of conversations) {
    seenIds.add(conv.id);
    const current = conv.runState;
    const prev = runtime.previousRunStates.get(conv.id);
    if (prev !== undefined) {
      const wasActive = prev === 'running' || prev === 'cancelling';
      if (wasActive && current === 'idle') {
        const optimisticAt = runtime.optimisticRunningAt.get(conv.id);
        runtime.optimisticRunningAt.delete(conv.id);
        if (optimisticAt === undefined || now - optimisticAt >= OPTIMISTIC_RUNNING_WINDOW_MS) {
          const outcome = runtime.pendingOutcome.get(conv.id) || conv.outcome;
          const conversationTitle =
            conv.title?.trim() || conv.summary?.trim() || 'Tarea sin título';
          const harnessName =
            adapter.name || AGENT_HARNESS_LABELS[adapter.id] || adapter.id;
          notifications.push({
            id: `ag_${adapter.id}_${conv.id.slice(0, 10)}_${now}_${nextSeq()}`,
            harnessId: adapter.id,
            harnessName,
            conversationId: conv.id,
            conversationTitle,
            title: `${harnessName} terminó la tarea`,
            detail: `Conversación: ${conversationTitle}`,
            ...(outcome ? { outcome } : {}),
            finishedAt: now,
          });
          runtime.pendingOutcome.delete(conv.id);
        }
      }
      if (current === 'running') runtime.optimisticRunningAt.delete(conv.id);
    }
    runtime.previousRunStates.set(conv.id, current);
  }

  if (runtime.previousRunStates.size > 300) {
    for (const key of Array.from(runtime.previousRunStates.keys())) {
      if (!seenIds.has(key)) {
        runtime.previousRunStates.delete(key);
        runtime.pendingOutcome.delete(key);
        runtime.optimisticRunningAt.delete(key);
        if (runtime.previousRunStates.size <= 200) break;
      }
    }
  }

  return notifications;
}

export function appendNotifications(
  target: AgentCompletionNotification[],
  incoming: AgentCompletionNotification[]
): void {
  if (incoming.length === 0) return;
  target.push(...incoming);
  if (target.length > MAX_NOTIFICATIONS) {
    target.splice(0, target.length - MAX_NOTIFICATIONS);
  }
}

export function reconcilePendingRequests(
  runtime: HarnessRuntime,
  found: unknown,
  now: number
): AgentPendingRequest[] {
  const adapter = runtime.adapter;
  const existingById = new Map(runtime.pendingRequests.map((r) => [r.id, r]));
  const seenRequestIds = new Set<string>();
  const accumulated: AgentPendingRequest[] = [];

  for (const req of Array.isArray(found) ? (found as AgentPendingRequest[]) : []) {
    if (!req || !req.id || seenRequestIds.has(req.id)) continue;
    seenRequestIds.add(req.id);
    if (runtime.dismissedRequestIds.has(req.id)) continue;
    const existing = existingById.get(req.id);
    accumulated.push({
      ...req,
      harnessId: adapter.id,
      harnessName: req.harnessName || adapter.name,
      options: (req.options || []).map((o) => ({ ...o })),
      createdAt: existing?.createdAt ?? req.createdAt ?? now,
    });
  }
  return accumulated.slice(0, MAX_PENDING_REQUESTS_PER_HARNESS);
}

export function recordDismissedRequestId(runtime: HarnessRuntime, requestId: string): void {
  runtime.dismissedRequestIds.add(requestId);
  if (runtime.dismissedRequestIds.size > MAX_DISMISSED_IDS) {
    const first = runtime.dismissedRequestIds.values().next().value;
    if (first) runtime.dismissedRequestIds.delete(first);
  }
}
