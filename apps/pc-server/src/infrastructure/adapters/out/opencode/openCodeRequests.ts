import type { AgentConversation, AgentPendingRequest } from '@artag/contracts';
import type { AgentRequestAnswer } from '../../../../domain/ports/out/AgentHarnessPort.js';
import {
  mapOpenCodeForm,
  mapOpenCodePermission,
  mapOpenCodeQuestion,
} from './openCodeMappers.js';
import { dedupeStrings } from './openCodeUtils.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

type ApiFn = <T>(pathname: string, init?: RequestInit, timeoutMs?: number) => Promise<T>;

export async function fetchOpenCodePendingRequests(
  api: ApiFn,
  dialect: 'cli' | 'rune' | null,
  conversations: AgentConversation[],
  formSessions: Set<string>
): Promise<AgentPendingRequest[]> {
  const requests: AgentPendingRequest[] = [];
  const seen = new Set<string>();
  const push = (item: AgentPendingRequest | null) => {
    if (!item || !item.id || seen.has(item.id)) return;
    seen.add(item.id);
    requests.push(item);
  };

  try {
    const perms = await api<{ data?: Raw[] }>('/api/permission/request');
    for (const raw of Array.isArray(perms?.data) ? perms.data : []) {
      if (raw && raw.id) push(mapOpenCodePermission(raw, conversations));
    }
  } catch {
    // retry on next poll
  }

  if (dialect === 'cli') {
    try {
      const qs = await api<{ data?: Raw[] }>('/api/question/request');
      for (const raw of Array.isArray(qs?.data) ? qs.data : []) {
        if (raw && raw.id) push(mapOpenCodeQuestion(raw, conversations));
      }
    } catch {
      // ignore
    }
  } else if (dialect === 'rune') {
    const candidateIds: string[] = [];
    for (const conv of conversations) {
      if (conv.runState === 'running' || formSessions.has(conv.id)) {
        candidateIds.push(conv.id);
      }
    }
    const ids = dedupeStrings(candidateIds).slice(0, 6);
    const found = new Set<string>();
    for (const sessionId of ids) {
      try {
        const res = await api<{ data?: Raw[] }>(
          `/api/session/${encodeURIComponent(sessionId)}/form`
        );
        const forms = Array.isArray(res?.data) ? res.data : [];
        if (forms.length > 0) found.add(sessionId);
        for (const raw of forms) {
          if (raw && raw.id) push(mapOpenCodeForm(raw, conversations));
        }
      } catch {
        // ignore busy or deleted session
      }
    }
    for (const sid of ids) {
      if (found.has(sid)) formSessions.add(sid);
      else formSessions.delete(sid);
    }
  }

  return requests;
}

export async function respondOpenCodeRequest(
  api: ApiFn,
  dialect: 'cli' | 'rune' | null,
  request: AgentPendingRequest,
  answer: AgentRequestAnswer
): Promise<void> {
  const id = request.id || '';

  if (id.startsWith('oc_perm_')) {
    const requestId = id.slice('oc_perm_'.length);
    const rawValue = (answer.value || '').trim();
    const reply =
      rawValue === 'once' || rawValue === 'always' || rawValue === 'reject'
        ? rawValue
        : answer.kind === 'always'
          ? 'always'
          : answer.kind === 'reject' || answer.kind === 'deny'
            ? 'reject'
            : 'once';
    const body = dialect === 'cli' ? { reply } : { decision: reply };
    await api(
      `/api/session/${encodeURIComponent(request.conversationId)}/permission/${encodeURIComponent(requestId)}/reply`,
      { method: 'POST', body: JSON.stringify(body) }
    );
    return;
  }

  if (id.startsWith('oc_q_')) {
    const requestId = id.slice('oc_q_'.length);
    const fieldKey = answer.fieldKey || 'q:0';
    const match = /^q:(\d+)$/.exec(fieldKey);
    const index = match ? Number(match[1]) : 0;
    const value = answer.value ?? '';
    let maxIndex = index;
    for (const opt of request.options || []) {
      const m = opt.fieldKey ? /^q:(\d+)$/.exec(opt.fieldKey) : null;
      if (m) maxIndex = Math.max(maxIndex, Number(m[1]));
    }
    const answers: string[][] = Array.from({ length: maxIndex + 1 }, () => []);
    answers[index] = value ? [String(value)] : [];
    await api(
      `/api/session/${encodeURIComponent(request.conversationId)}/question/${encodeURIComponent(requestId)}/reply`,
      { method: 'POST', body: JSON.stringify({ answers }) }
    );
    return;
  }

  if (id.startsWith('oc_form_')) {
    const formId = id.slice('oc_form_'.length);
    const fieldKey = answer.fieldKey || '';
    const value = answer.value ?? '';
    let parsed: unknown = String(value);
    try {
      const formsRes = await api<{ data?: Raw[] }>(
        `/api/session/${encodeURIComponent(request.conversationId)}/form`
      );
      const forms = Array.isArray(formsRes?.data) ? formsRes.data : [];
      const form = forms.find((f) => String(f?.id || '') === formId);
      const field = Array.isArray(form?.fields)
        ? (form!.fields as Raw[]).find((f) => String(f?.key || '') === fieldKey)
        : undefined;
      if (field) {
        if (field.type === 'boolean') parsed = value === 'true' || value === '1';
        else if (field.type === 'number' || field.type === 'integer') parsed = Number(value);
        else if (field.type === 'multiselect') parsed = [String(value)];
        else parsed = String(value);
      }
    } catch {
      // send as string if form metadata unavailable
    }
    await api(
      `/api/session/${encodeURIComponent(request.conversationId)}/form/${encodeURIComponent(formId)}/reply`,
      { method: 'POST', body: JSON.stringify({ answer: { [fieldKey]: parsed } }) }
    );
    return;
  }

  throw new Error('Solicitud de OpenCode no reconocida');
}
