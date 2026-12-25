import type {
  AgentConversation,
  AgentPendingRequest,
  AgentRequestOption,
  AgentRunState,
  AgentTaskOutcome,
} from '@artag/contracts';
import {
  MAX_DETAIL_LEN,
  normalizeOpenCodeOutcome,
  optionText,
  optionValue,
  summarizeMetadata,
  toIsoTime,
} from './openCodeUtils.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

export function findConversationTitle(
  conversations: AgentConversation[],
  id: string,
  fallback = 'OpenCode'
): string {
  const found = conversations.find((c) => c.id === id);
  return found?.title || fallback;
}

export function mapOpenCodeSession(
  raw: Raw,
  activeIds: Set<string>,
  activeLookupOk: boolean,
  liveStatus: Map<string, { state: AgentRunState; at: number }>,
  liveOutcome: Map<string, AgentTaskOutcome>
): AgentConversation {
  const id = String(raw.id || '');
  const updatedMs =
    typeof raw.time?.updated === 'number'
      ? raw.time.updated
      : typeof raw.time?.created === 'number'
        ? raw.time.created
        : 0;
  const updatedIso =
    updatedMs > 0 ? new Date(updatedMs).toISOString() : toIsoTime(raw.time?.updated || raw.time?.created);

  let runState: AgentRunState = 'idle';
  if (activeIds.has(id)) {
    runState = 'running';
  } else if (!activeLookupOk) {
    const live = liveStatus.get(id);
    if (live && live.state === 'running' && Date.now() - live.at < 90_000) runState = 'running';
  }

  const outcome =
    normalizeOpenCodeOutcome(raw.outcome) ||
    (runState === 'idle' ? liveOutcome.get(id) : undefined);

  const title =
    (typeof raw.title === 'string' && raw.title.trim()) ||
    `Sesión ${id.slice(0, 8) || 'OpenCode'}`;

  let summary = '';
  if (raw.agent || raw.model?.id) {
    const parts: string[] = [];
    if (raw.agent) parts.push(String(raw.agent));
    if (raw.model?.id) parts.push(String(raw.model.id));
    summary = parts.join(' · ');
  } else if (typeof raw.location?.directory === 'string') {
    summary = raw.location.directory;
  }
  summary = summary.replace(/\s+/g, ' ').trim().slice(0, 90);

  const tags: string[] = [];
  if (Array.isArray(raw.metadata?.tags)) {
    for (const t of raw.metadata.tags) {
      if (typeof t === 'string' && t.trim()) tags.push(t.trim());
    }
  }

  return {
    id,
    harnessId: 'opencode',
    title,
    summary,
    runState,
    pinned: false,
    starred: false,
    archived: raw.time?.archived != null || raw.archived === true,
    tags,
    updateTime: updatedIso,
    ...(outcome ? { outcome } : {}),
  };
}

export function mapOpenCodePermission(
  raw: Raw,
  conversations: AgentConversation[]
): AgentPendingRequest {
  const sessionID = String(raw.sessionID || '');
  const action = String(raw.action || 'acción');
  const resources: string[] = Array.isArray(raw.resources)
    ? raw.resources.map((x: unknown) => String(x))
    : Array.isArray(raw.patterns)
      ? raw.patterns.map((x: unknown) => String(x))
      : [];
  const meta = raw.metadata;
  const metaCommand =
    meta && typeof meta === 'object'
      ? (meta as Raw).command || (meta as Raw).cmd || (meta as Raw).filePath || ''
      : '';
  const detailParts: string[] = [];
  if (metaCommand) detailParts.push(String(metaCommand));
  if (resources.length > 0) detailParts.push(resources.join('\n'));
  if (typeof raw.message === 'string' && raw.message.trim()) detailParts.push(raw.message.trim());
  const metaSummary = summarizeMetadata(meta);
  if (metaSummary && detailParts.length === 0) detailParts.push(metaSummary);

  const title =
    typeof raw.message === 'string' && raw.message.trim()
      ? raw.message.trim()
      : `Permiso: ${action}`;

  return {
    id: `oc_perm_${String(raw.id || '')}`,
    harnessId: 'opencode',
    harnessName: 'OpenCode',
    conversationId: sessionID,
    conversationTitle: findConversationTitle(conversations, sessionID, 'OpenCode'),
    kind: 'permission',
    title: title.slice(0, 160),
    detail: detailParts.join('\n').slice(0, MAX_DETAIL_LEN),
    options: [
      { id: 'oc_allow_once', label: 'Permitir una vez', style: 'primary', kind: 'approve', value: 'once' },
      { id: 'oc_allow_always', label: 'Permitir siempre', style: 'neutral', kind: 'always', value: 'always' },
      { id: 'oc_reject', label: 'Rechazar', style: 'danger', kind: 'reject', value: 'reject' },
    ],
    createdAt: Date.now(),
  };
}

export function mapOpenCodeQuestion(
  raw: Raw,
  conversations: AgentConversation[]
): AgentPendingRequest | null {
  const sessionID = String(raw.sessionID || '');
  const questions: Raw[] = Array.isArray(raw.questions) ? raw.questions : [];
  if (questions.length === 0) return null;
  const options: AgentRequestOption[] = [];
  const details: string[] = [];
  let optionIndex = 0;

  questions.forEach((q, qi) => {
    const question = String(q?.question || q?.header || 'Pregunta');
    details.push(questions.length > 1 ? `${qi + 1}. ${question}` : question);
    const qOptions: unknown[] = Array.isArray(q?.options) ? q.options : [];
    qOptions.forEach((o) => {
      const label = optionText(o);
      const value = optionValue(o);
      const description =
        o && typeof o === 'object' && (o as Raw).description
          ? String((o as Raw).description)
          : undefined;
      options.push({
        id: `oc_q_${qi}_${optionIndex++}`,
        label: questions.length > 1 ? `${String(q?.header || qi + 1)}: ${label}` : label,
        description,
        style: optionIndex === 1 ? 'primary' : 'neutral',
        kind: 'choice',
        value,
        fieldKey: `q:${qi}`,
        multi: Boolean(q?.multiple),
      });
    });
    if (qOptions.length === 0) {
      options.push({
        id: `oc_q_${qi}_custom_${optionIndex++}`,
        label: `Responder: ${String(q?.header || 'respuesta')}`,
        style: 'primary',
        kind: 'choice',
        value: '',
        fieldKey: `q:${qi}`,
      });
    }
  });

  const first = questions[0];
  const title =
    questions.length === 1
      ? String(first?.header || 'OpenCode necesita tu respuesta')
      : 'OpenCode necesita tu respuesta';
  return {
    id: `oc_q_${String(raw.id || '')}`,
    harnessId: 'opencode',
    harnessName: 'OpenCode',
    conversationId: sessionID,
    conversationTitle: findConversationTitle(conversations, sessionID, 'OpenCode'),
    kind: 'question',
    title: title.slice(0, 160),
    detail: details.join('\n').slice(0, MAX_DETAIL_LEN),
    options,
    createdAt: Date.now(),
  };
}

export function mapOpenCodeForm(
  raw: Raw,
  conversations: AgentConversation[]
): AgentPendingRequest | null {
  const sessionID = String(raw.sessionID || '');
  const fields: Raw[] = Array.isArray(raw.fields) ? raw.fields : [];
  const options: AgentRequestOption[] = [];
  const details: string[] = [];
  let optionIndex = 0;

  for (const field of fields) {
    if (!field || field.type === 'external' || field.hidden === true) continue;
    const key = String(field.key || '');
    if (!key) continue;
    const label = String(field.title || field.description || key);
    details.push(field.description ? `${label}: ${String(field.description)}` : label);
    const fOptions: unknown[] = Array.isArray(field.options) ? field.options : [];

    if (field.type === 'boolean') {
      options.push({
        id: `oc_form_${optionIndex++}`,
        label: `${label}: Sí`,
        style: 'primary',
        kind: 'choice',
        value: 'true',
        fieldKey: key,
      });
      options.push({
        id: `oc_form_${optionIndex++}`,
        label: `${label}: No`,
        style: 'danger',
        kind: 'reject',
        value: 'false',
        fieldKey: key,
      });
    } else if (fOptions.length > 0) {
      for (const o of fOptions) {
        const value = optionValue(o);
        const optLabel = optionText(o);
        const description =
          o && typeof o === 'object' && (o as Raw).description
            ? String((o as Raw).description)
            : undefined;
        options.push({
          id: `oc_form_${optionIndex++}`,
          label: fields.length > 1 ? `${label}: ${optLabel}` : optLabel,
          description,
          style: optionIndex === 1 ? 'primary' : 'neutral',
          kind: 'choice',
          value,
          fieldKey: key,
          multi: field.type === 'multiselect',
        });
      }
    } else {
      options.push({
        id: `oc_form_${optionIndex++}`,
        label: `Responder: ${label}`,
        style: 'primary',
        kind: 'choice',
        value: '',
        fieldKey: key,
      });
    }
  }

  if (options.length === 0) return null;
  return {
    id: `oc_form_${String(raw.id || '')}`,
    harnessId: 'opencode',
    harnessName: 'OpenCode',
    conversationId: sessionID,
    conversationTitle: findConversationTitle(conversations, sessionID, 'OpenCode'),
    kind: 'question',
    title: (typeof raw.title === 'string' && raw.title.trim()) || 'OpenCode necesita tu respuesta',
    detail: details.join('\n').slice(0, MAX_DETAIL_LEN),
    options,
    createdAt: Date.now(),
  };
}
